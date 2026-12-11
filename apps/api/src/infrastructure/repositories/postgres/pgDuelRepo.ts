import type { ClientBase, Pool, PoolClient } from 'pg';
import type { ActivityType } from '../../../core/entities/activity.js';
import type { Duel, DuelOutcome, DuelParticipant, DuelSide, DuelStatus } from '../../../core/entities/duel.js';
import { teamAvatarPath, type TeamRole } from '../../../core/entities/team.js';
import type {
  DuelAnswer,
  DuelAnswerRefusal,
  DuelCancelRefusal,
  DuelCaptainRequest,
  DuelConfirmation,
  DuelConfirmationRefusal,
  DuelDetailReading,
  DuelDistances,
  DuelLineupEntry,
  DuelPlayerRequest,
  DuelProposal,
  DuelProposalRefusal,
  DuelReading,
  DuelSelection,
  DuelSelectionChange,
  DuelSelectionRefusal,
  DuelSettlement,
  DuelSideCounts,
  IDuelRepository,
  ProposedDuel,
} from '../../../core/ports/duelRepository.js';
import {
  DUEL_SETTLE_BATCH_SIZE,
  deriveDuelState,
  duelClosingCutoff,
  opposingSide,
} from '../../../core/services/duelRules.js';
import { duelPoints } from '../../../core/services/duelPoints.js';
import { visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';
import { PUBLIC_COLUMNS, toPublicPlayer, type PublicPlayerRow } from './pgSocialRepo.js';

type Db = Pick<ClientBase, 'query'>;

/** Issue d'une transaction : `commit` valide ses écritures, `rollback` les annule. */
type Outcome<T> = { commit: T } | { rollback: T };

/**
 * Plus grande distance qu'une colonne INTEGER peut garder (2 147 483 647 m). Chaque somme de
 * distances d'un duel est plafonnée à cette valeur avant son cast : deux sorties acceptées
 * dépassaient sinon l'entier, et l'erreur 22003 faisait échouer la lecture et la clôture du duel.
 */
const DISTANCE_MAX_SQL = '2147483647';

/**
 * Sortie qui compte pour un duel (`d` duels, `p` duel_participants, `a` activities) : miroir
 * exact d'`isDuelEligible` (core/services/duelRules.ts). UNE seule constante, pour la lecture
 * d'un duel en cours comme pour la clôture : le score lu et le score figé appliquent les mêmes
 * filtres. Une sortie rejouée est la même ligne (`clientActivityId`) : elle compte une fois.
 */
export const DUEL_ELIGIBLE_ACTIVITY_SQL = `a.player_id = p.player_id AND p.duel_id = d.id AND p.confirmed_at IS NOT NULL
         AND a.activity_type = d.sport AND a.started_at >= d.starts_at
         AND a.started_at < d.competition_ends_at AND a.created_at < d.sync_ends_at
         AND NOT a.is_simulated`;

/** Statuts enregistrés d'un duel ouvert ; les autres sont terminés. */
const OPEN_STATUSES_SQL = `('proposed', 'preparing', 'active')`;

/**
 * Le duel `duel` engage l'équipe `teamId` (#199) : préparé, en cours, ou proposé par elle. Une
 * proposition reçue n'engage pas. Même règle que `engagesTeam` (mémoire) et `has_open_duel`
 * (`PgTeamRepository.standing`).
 */
function engagesTeamSql(duel: string, teamId: string): string {
  return `(${duel}.status IN ('preparing', 'active')
           OR (${duel}.status = 'proposed' AND ${duel}.challenger_team_id = ${teamId}))`;
}
const FINISHED_STATUSES_SQL = `('closed', 'declined', 'cancelled')`;

const DUEL_COLUMNS = `d.id, d.challenger_team_id, d.challenged_team_id, d.sport, d.participant_count, d.status,
       d.created_at, d.pending_until, d.answered_at, d.starts_at, d.competition_ends_at, d.sync_ends_at,
       d.finished_at, d.challenger_distance_meters, d.challenged_distance_meters, d.outcome, d.awards_points,
       (SELECT tp.points FROM team_duel_points tp WHERE tp.duel_id = d.id AND tp.side = 'challenger') AS challenger_points,
       (SELECT tp.points FROM team_duel_points tp WHERE tp.duel_id = d.id AND tp.side = 'challenged') AS challenged_points`;

interface DuelRow {
  id: string;
  challenger_team_id: string;
  challenged_team_id: string;
  sport: ActivityType;
  participant_count: number;
  status: DuelStatus;
  created_at: Date;
  pending_until: Date;
  answered_at: Date | null;
  starts_at: Date | null;
  competition_ends_at: Date | null;
  sync_ends_at: Date | null;
  finished_at: Date | null;
  challenger_distance_meters: number | null;
  challenged_distance_meters: number | null;
  outcome: DuelOutcome | null;
  awards_points: boolean;
  challenger_points: number | null;
  challenged_points: number | null;
}

/** Duel lu par un joueur : noms des équipes, sa participation (`vp`) et son appartenance (`vm`). */
interface ReadingRow extends DuelRow {
  challenger_name: string;
  challenged_name: string;
  challenger_avatar_updated_at: Date | null;
  challenged_avatar_updated_at: Date | null;
  viewer_side: DuelSide | null;
  viewer_selected_at: Date | null;
  viewer_confirmed_at: Date | null;
  viewer_distance_meters: number | null;
  viewer_team_id: string | null;
  viewer_role: TeamRole | null;
}

/**
 * `$1` : le lecteur. Au plus une ligne `vp` (clé primaire `(duel_id, player_id)`) et une
 * ligne `vm` (clé primaire `team_members.player_id`) par duel.
 */
const READING_SQL = `SELECT ${DUEL_COLUMNS},
       ct.name AS challenger_name, dt.name AS challenged_name,
       ct.avatar_updated_at AS challenger_avatar_updated_at,
       dt.avatar_updated_at AS challenged_avatar_updated_at,
       vp.side AS viewer_side, vp.selected_at AS viewer_selected_at,
       vp.confirmed_at AS viewer_confirmed_at, vp.distance_meters AS viewer_distance_meters,
       vm.team_id AS viewer_team_id, vm.role AS viewer_role
  FROM duels d
  JOIN teams ct ON ct.id = d.challenger_team_id
  JOIN teams dt ON dt.id = d.challenged_team_id
  LEFT JOIN duel_participants vp ON vp.duel_id = d.id AND vp.player_id = $1
  LEFT JOIN team_members vm
         ON vm.player_id = $1 AND vm.team_id IN (d.challenger_team_id, d.challenged_team_id)`;

/** Accès : membre actuel de l'une des deux équipes, ou participant (même parti de l'équipe). */
const VIEWER_ACCESS_SQL = '(vp.player_id IS NOT NULL OR vm.player_id IS NOT NULL)';

interface CountRow {
  duel_id: string;
  side: DuelSide;
  selected: number;
  confirmed: number;
}

/** Duel que `close` vient de clore : de quoi calculer ses points d'équipe. */
interface ClosedDuelRow {
  id: string;
  challenger_team_id: string;
  challenged_team_id: string;
  participant_count: number;
  outcome: DuelOutcome;
  challenger_distance_meters: number;
  challenged_distance_meters: number;
  awards_points: boolean;
}

interface ScoreRow {
  duel_id: string;
  side: DuelSide;
  distance_meters: number;
  viewer_meters: number;
}

interface LineupRow extends PublicPlayerRow {
  lineup_confirmed_at: Date | null;
}

interface LockedTeam {
  id: string;
  name: string;
  closed_at: Date | null;
}

/** Duel verrouillé par une écriture, avec le nom de ses deux équipes. */
interface LockedDuel {
  duel: Duel;
  teamNames: Record<DuelSide, string>;
}

/** Joueur qui agit sur un duel : son équipe actuelle (l'une des deux) et sa participation. */
interface Actor {
  memberSide: DuelSide | null;
  role: TeamRole | null;
  participantSide: DuelSide | null;
}

function toDuel(row: DuelRow): Duel {
  const { starts_at: startsAt, competition_ends_at: competitionEndsAt, sync_ends_at: syncEndsAt } = row;
  const { challenger_distance_meters: challenger, challenged_distance_meters: challenged, outcome } = row;
  return {
    id: row.id,
    challengerTeamId: row.challenger_team_id,
    challengedTeamId: row.challenged_team_id,
    sport: row.sport,
    participantCount: row.participant_count,
    status: row.status,
    createdAt: row.created_at,
    pendingUntil: row.pending_until,
    answeredAt: row.answered_at,
    schedule:
      startsAt !== null && competitionEndsAt !== null && syncEndsAt !== null
        ? { startsAt, competitionEndsAt, syncEndsAt }
        : null,
    finishedAt: row.finished_at,
    result:
      outcome !== null && challenger !== null && challenged !== null
        ? {
            challengerDistanceMeters: challenger,
            challengedDistanceMeters: challenged,
            outcome,
            points:
              row.challenger_points !== null && row.challenged_points !== null
                ? { challenger: row.challenger_points, challenged: row.challenged_points }
                : null,
          }
        : null,
    awardsPoints: row.awards_points,
  };
}

const teamIdOf = (duel: Duel, side: DuelSide) =>
  side === 'challenger' ? duel.challengerTeamId : duel.challengedTeamId;

const sideOfTeam = (duel: Pick<DuelRow, 'challenger_team_id'>, teamId: string): DuelSide =>
  teamId === duel.challenger_team_id ? 'challenger' : 'challenged';

/**
 * Duels entre équipes en PostgreSQL (#150), garanties du port `IDuelRepository`.
 *
 * Verrous : chaque écriture verrouille les deux équipes (`ORDER BY id`), puis le duel, et relit
 * sous ces verrous ce qu'elle vérifie ; même ordre que `PgTeamRepository` (équipe, puis ses
 * duels par `id`). Le règlement ne verrouille que des duels. Jamais de verrou sur `players`.
 * Lectures : un instantané (`REPEATABLE READ`, lecture seule) pour que le duel, ses effectifs,
 * son score et sa sélection soient lus au même instant.
 */
export class PgDuelRepository implements IDuelRepository {
  constructor(private readonly pool: Pool) {}

  findForViewer(query: {
    duelId: string;
    viewerId: string;
    hiddenIds: readonly string[];
  }): Promise<DuelDetailReading | null> {
    const { duelId, viewerId } = query;
    if (!isUuid(duelId) || !isUuid(viewerId)) return Promise.resolve(null);

    return this.snapshot(async (client) => {
      const { rows } = await client.query<ReadingRow>(
        `${READING_SQL}
          WHERE d.id = $2 AND ${VIEWER_ACCESS_SQL}`,
        [viewerId, duelId],
      );
      const [reading] = await this.readings(client, viewerId, rows);
      if (!reading) return null;
      const opponentSide = reading.viewerSide === 'challenger' ? 'challenged' : 'challenger';
      return {
        ...reading,
        lineup: await this.lineup(client, reading, viewerId, query.hiddenIds, reading.viewerSide),
        opponentLineup: await this.lineup(client, reading, viewerId, query.hiddenIds, opponentSide),
      };
    });
  }

  listForViewer(query: { viewerId: string; openLimit: number; finishedLimit: number }): Promise<DuelReading[]> {
    const { viewerId } = query;
    if (!isUuid(viewerId)) return Promise.resolve([]);

    // `visible` : duels de son équipe actuelle (de chaque côté) et duels dont il est participant.
    // Chaque groupe est limité dans sa propre requête, après le filtre d'accès.
    return this.snapshot(async (client) => {
      const { rows } = await client.query<ReadingRow>(
        `WITH visible AS (
           SELECT d.id FROM team_members m JOIN duels d ON d.challenger_team_id = m.team_id WHERE m.player_id = $1
           UNION
           SELECT d.id FROM team_members m JOIN duels d ON d.challenged_team_id = m.team_id WHERE m.player_id = $1
           UNION
           SELECT duel_id FROM duel_participants WHERE player_id = $1
         ),
         seen AS (
           (SELECT d.id, d.created_at, 0 AS duel_group FROM duels d
             WHERE d.id IN (SELECT id FROM visible) AND d.status IN ${OPEN_STATUSES_SQL}
             ORDER BY d.created_at DESC, d.id DESC
             LIMIT $2)
           UNION ALL
           (SELECT d.id, d.created_at, 1 AS duel_group FROM duels d
             WHERE d.id IN (SELECT id FROM visible) AND d.status IN ${FINISHED_STATUSES_SQL}
             ORDER BY d.created_at DESC, d.id DESC
             LIMIT $3)
         )
         ${READING_SQL}
         JOIN seen s ON s.id = d.id
         ORDER BY s.duel_group, s.created_at DESC, s.id DESC`,
        [viewerId, query.openLimit, query.finishedLimit],
      );
      return this.readings(client, viewerId, rows);
    });
  }

  propose(proposal: DuelProposal): Promise<ProposedDuel | DuelProposalRefusal> {
    return this.transaction<ProposedDuel | DuelProposalRefusal>(async (client) => {
      const { captainId, at } = proposal;
      if (!isUuid(captainId)) return { rollback: 'no-team' };
      const opponentId = isUuid(proposal.opponentTeamId) ? proposal.opponentTeamId.toLowerCase() : null;

      // Équipe du capitaine lue sans verrou, puis les deux équipes verrouillées et l'appartenance
      // relue : un départ simultané a pu la changer.
      const { rows: current } = await client.query<{ team_id: string }>(
        'SELECT team_id FROM team_members WHERE player_id = $1',
        [captainId],
      );
      const myTeamId = current[0]?.team_id;
      if (myTeamId === undefined) return { rollback: 'no-team' };
      const teams = await this.lockTeams(client, opponentId === null ? [myTeamId] : [myTeamId, opponentId]);
      const myTeam = teams.get(myTeamId);
      const role = await this.roleIn(client, captainId, myTeamId);
      if (!myTeam || myTeam.closed_at !== null || role === null) return { rollback: 'no-team' };
      if (role !== 'captain') return { rollback: 'not-captain' };

      const opponent = opponentId === null ? undefined : teams.get(opponentId);
      if (!opponent || opponent.closed_at !== null || opponent.id === myTeamId) {
        return { rollback: 'opponent-not-found' };
      }
      if (await this.teamsBlocked(client, myTeamId, opponent.id)) return { rollback: 'opponent-not-found' };
      const challengedCaptainId = await this.captainOf(client, opponent.id);
      if (challengedCaptainId === null) return { rollback: 'opponent-not-found' };

      const visible = await this.visibleMemberIds(client, myTeamId, captainId, proposal.hiddenIds);
      if (visible.length < proposal.participantCount) return { rollback: 'not-enough-members' };

      // Un seul duel engagé par équipe (#199) : une proposition reçue n'engage pas, l'équipe
      // défiée peut en recevoir plusieurs tant qu'elle n'en accepte aucune. Duels hors délai de
      // l'une ou l'autre équipe : annulés à leur échéance, comme `settle`. Toute proposition qui
      // concerne une équipe prend son verrou (ci-dessus) : la vérification qui suit ne peut pas
      // être devancée.
      await client.query(
        `UPDATE duels SET status = 'cancelled', finished_at = pending_until
          WHERE (challenger_team_id IN ($1::uuid, $2::uuid) OR challenged_team_id IN ($1::uuid, $2::uuid))
            AND status IN ('proposed', 'preparing') AND pending_until <= $3`,
        [myTeamId, opponent.id, at],
      );
      const { rows: open } = await client.query<{ team_id: string }>(
        `SELECT DISTINCT t.team_id
           FROM duels d
          CROSS JOIN LATERAL (VALUES (d.challenger_team_id), (d.challenged_team_id)) AS t(team_id)
          WHERE (d.challenger_team_id IN ($1::uuid, $2::uuid) OR d.challenged_team_id IN ($1::uuid, $2::uuid))
            AND ${engagesTeamSql('d', 't.team_id')}
            AND t.team_id IN ($1::uuid, $2::uuid)`,
        [myTeamId, opponent.id],
      );
      const busy = new Set(open.map((row) => row.team_id));
      // Les annulations hors délai restent valables même si un autre duel est encore ouvert.
      if (busy.has(myTeamId)) return { commit: 'team-duel-open' };
      if (busy.has(opponent.id)) return { commit: 'opponent-duel-open' };
      const { rows: created } = await client.query<{ id: string }>(
        `INSERT INTO duels (challenger_team_id, challenged_team_id, sport, participant_count, status,
                            created_at, pending_until)
         VALUES ($1, $2, $3, $4, 'proposed', $5, $6)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [myTeamId, opponent.id, proposal.sport, proposal.participantCount, at, proposal.pendingUntil],
      );
      const [duel] = created;
      // Filet de sécurité `duels_open_pair_uniq` : inatteignable sous les verrous ci-dessus.
      if (!duel) return { commit: 'team-duel-open' };
      return { commit: { duelId: duel.id, challengerTeamName: myTeam.name, challengedCaptainId } };
    });
  }

  answer(answer: DuelAnswer): Promise<'accepted' | 'declined' | DuelAnswerRefusal> {
    return this.transaction<'accepted' | 'declined' | DuelAnswerRefusal>(async (client) => {
      const locked = await this.lockDuel(client, answer.duelId);
      const actor = locked && (await this.actorOf(client, locked.duel, answer.captainId));
      if (!locked || !actor) return { rollback: 'not-found' };
      const { duel } = locked;
      if (actor.memberSide !== 'challenged' || actor.role !== 'captain') return { rollback: 'not-captain' };
      if (deriveDuelState(duel, answer.at).status !== 'proposed') return { rollback: 'not-proposed' };

      if (!answer.accept) {
        await client.query(
          `UPDATE duels SET status = 'declined', answered_at = $2, finished_at = $2 WHERE id = $1`,
          [duel.id, answer.at],
        );
        return { commit: 'declined' };
      }

      if (await this.teamsBlocked(client, duel.challengerTeamId, duel.challengedTeamId)) {
        return { rollback: 'opponent-not-found' };
      }
      const visible = await this.visibleMemberIds(client, duel.challengedTeamId, answer.captainId, answer.hiddenIds);
      if (visible.length < duel.participantCount) return { rollback: 'not-enough-members' };

      // Plusieurs demandes reçues restent ouvertes (#199) : une seule peut être acceptée à la
      // fois. Toute acceptation verrouille l'équipe défiée, donc deux acceptations simultanées
      // se succèdent et la seconde voit la première. Un duel hors délai n'engage plus.
      const { rowCount: engaged } = await client.query(
        `SELECT 1 FROM duels
          WHERE id <> $1 AND (challenger_team_id = $2 OR challenged_team_id = $2)
            AND (status = 'active' OR (status = 'preparing' AND pending_until > $3))
          LIMIT 1`,
        [duel.id, duel.challengedTeamId, answer.at],
      );
      if (engaged) return { rollback: 'team-duel-open' };

      await client.query(
        `UPDATE duels SET status = 'preparing', answered_at = $2, pending_until = $3 WHERE id = $1`,
        [duel.id, answer.at, answer.pendingUntil],
      );
      // Seules les propositions ENVOYÉES par l'une des deux équipes sont annulées : elles
      // l'engageraient dans un second duel. Les demandes reçues restent en attente (sans
      // pouvoir être acceptées pendant ce duel) : annuler ce duel ne fait rien perdre d'autre.
      await client.query(
        `UPDATE duels SET status = 'cancelled', finished_at = LEAST(pending_until, $4)
          WHERE id <> $1 AND status = 'proposed' AND challenger_team_id IN ($2::uuid, $3::uuid)`,
        [duel.id, duel.challengerTeamId, duel.challengedTeamId, answer.at],
      );
      return { commit: 'accepted' };
    });
  }

  replaceSelection(selection: DuelSelection): Promise<DuelSelectionChange | DuelSelectionRefusal> {
    return this.transaction<DuelSelectionChange | DuelSelectionRefusal>(async (client) => {
      const locked = await this.lockDuel(client, selection.duelId);
      const actor = locked && (await this.actorOf(client, locked.duel, selection.captainId));
      if (!locked || !actor) return { rollback: 'not-found' };
      const { duel } = locked;
      const side = actor.memberSide;
      if (side === null || actor.role !== 'captain') return { rollback: 'not-captain' };
      if (deriveDuelState(duel, selection.at).status !== 'preparing') return { rollback: 'not-preparing' };
      if (selection.playerIds.length > duel.participantCount) return { rollback: 'too-many' };

      const playerIds = selection.playerIds.map((playerId) => playerId.toLowerCase());
      const visible = new Set(
        await this.visibleMemberIds(client, teamIdOf(duel, side), selection.captainId, selection.hiddenIds),
      );
      if (playerIds.some((playerId) => !visible.has(playerId))) return { rollback: 'player-not-found' };

      // Retirés : leur ligne disparaît avec leur confirmation ; gardés : ligne intacte ;
      // nouveaux : sans confirmation. `RETURNING` ne renvoie que les lignes insérées.
      await client.query(
        `DELETE FROM duel_participants
          WHERE duel_id = $1 AND side = $2 AND NOT (player_id = ANY($3::uuid[]))`,
        [duel.id, side, playerIds],
      );
      const { rows: added } = await client.query<{ player_id: string }>(
        `INSERT INTO duel_participants (duel_id, player_id, side, selected_at)
         SELECT $1, selected.player_id, $2, $4 FROM unnest($3::uuid[]) AS selected(player_id)
         ON CONFLICT (duel_id, player_id) DO NOTHING
         RETURNING player_id`,
        [duel.id, side, playerIds, selection.at],
      );
      return {
        commit: {
          addedPlayerIds: added.map((row) => row.player_id),
          opponentTeamName: locked.teamNames[opposingSide(side)],
        },
      };
    });
  }

  confirm(confirmation: DuelConfirmation): Promise<'confirmed' | 'started' | DuelConfirmationRefusal> {
    return this.transaction<'confirmed' | 'started' | DuelConfirmationRefusal>(async (client) => {
      const refusal = await this.checkSelectedPlayer(client, confirmation);
      if (refusal !== null) return { rollback: refusal };

      await client.query(
        `UPDATE duel_participants SET confirmed_at = $3
          WHERE duel_id = $1 AND player_id = $2 AND confirmed_at IS NULL`,
        [confirmation.duelId, confirmation.playerId, confirmation.at],
      );
      // Départ dans la même transaction si chaque côté compte exactement `participant_count`
      // confirmations ; deux dernières confirmations simultanées se suivent sous le verrou du
      // duel, et la seconde relit celle de la première : un seul départ.
      const { schedule } = confirmation;
      const { rowCount } = await client.query(
        `UPDATE duels d
            SET status = 'active', starts_at = $2, competition_ends_at = $3, sync_ends_at = $4,
                awards_points = TRUE
          WHERE d.id = $1 AND d.status = 'preparing'
            AND (SELECT count(*) FROM duel_participants p
                  WHERE p.duel_id = d.id AND p.side = 'challenger' AND p.confirmed_at IS NOT NULL) = d.participant_count
            AND (SELECT count(*) FROM duel_participants p
                  WHERE p.duel_id = d.id AND p.side = 'challenged' AND p.confirmed_at IS NOT NULL) = d.participant_count`,
        [confirmation.duelId, schedule.startsAt, schedule.competitionEndsAt, schedule.syncEndsAt],
      );
      return { commit: (rowCount ?? 0) > 0 ? 'started' : 'confirmed' };
    });
  }

  withdrawConfirmation(request: DuelPlayerRequest): Promise<'withdrawn' | DuelConfirmationRefusal> {
    return this.transaction<'withdrawn' | DuelConfirmationRefusal>(async (client) => {
      const refusal = await this.checkSelectedPlayer(client, request);
      if (refusal !== null) return { rollback: refusal };

      await client.query('UPDATE duel_participants SET confirmed_at = NULL WHERE duel_id = $1 AND player_id = $2', [
        request.duelId,
        request.playerId,
      ]);
      return { commit: 'withdrawn' };
    });
  }

  cancel(request: DuelCaptainRequest): Promise<'cancelled' | DuelCancelRefusal> {
    return this.transaction<'cancelled' | DuelCancelRefusal>(async (client) => {
      const locked = await this.lockDuel(client, request.duelId);
      const actor = locked && (await this.actorOf(client, locked.duel, request.captainId));
      if (!locked || !actor) return { rollback: 'not-found' };
      if (actor.memberSide === null || actor.role !== 'captain') return { rollback: 'not-captain' };
      const { status } = deriveDuelState(locked.duel, request.at);
      if (status !== 'proposed' && status !== 'preparing') return { rollback: 'not-cancellable' };

      await client.query(`UPDATE duels SET status = 'cancelled', finished_at = $2 WHERE id = $1`, [
        locked.duel.id,
        request.at,
      ]);
      return { commit: 'cancelled' };
    });
  }

  settle(at: Date, duelIds?: readonly string[]): Promise<DuelSettlement> {
    return this.transaction<DuelSettlement>(async (client) => {
      const cutoff = duelClosingCutoff(at);
      const due = duelIds === undefined
        ? await this.lockDueBatch(client, at, cutoff)
        : await this.lockDueDuels(client, duelIds, at, cutoff);

      if (due.cancelledIds.length > 0) {
        await client.query(
          `UPDATE duels SET status = 'cancelled', finished_at = pending_until
            WHERE id = ANY($1::uuid[]) AND status IN ('proposed', 'preparing')`,
          [due.cancelledIds],
        );
      }
      // Chaque clôture dans son point de sauvegarde : un duel qui échoue est journalisé et
      // reste actif, sans annuler les annulations ni les autres clôtures du lot.
      const closedIds: string[] = [];
      for (const duelId of due.closedIds) {
        await client.query('SAVEPOINT duel_close');
        try {
          await this.close(client, [duelId], at);
          await client.query('RELEASE SAVEPOINT duel_close');
          closedIds.push(duelId);
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT duel_close');
          console.error(`Échec de la clôture du duel ${duelId}`, error);
        }
      }
      return { commit: { cancelledIds: due.cancelledIds, closedIds } };
    });
  }

  /**
   * Clôture de duels verrouillés : contributions, puis totaux, issue et statut, puis une
   * notification `duel_closed` par participant, en instructions séparées de la même
   * transaction (chacune voit les écritures de la précédente, contrairement à des CTE
   * modifiantes enchaînées qui partagent un instantané).
   */
  private async close(client: PoolClient, duelIds: string[], at: Date): Promise<void> {
    await client.query(
      `UPDATE duel_participants p
          SET distance_meters = (
                SELECT LEAST(COALESCE(SUM(a.distance_meters), 0), ${DISTANCE_MAX_SQL})::integer
                  FROM activities a
                 WHERE ${DUEL_ELIGIBLE_ACTIVITY_SQL})
         FROM duels d
        WHERE d.id = p.duel_id AND d.id = ANY($1::uuid[]) AND d.status = 'active'
          AND p.confirmed_at IS NOT NULL`,
      [duelIds],
    );
    // Issue : miroir de `duelOutcome`, égalité au mètre près (0 contre 0 compris).
    const { rows: closed } = await client.query<ClosedDuelRow>(
      `UPDATE duels d
          SET status = 'closed', finished_at = $2,
              challenger_distance_meters = t.challenger,
              challenged_distance_meters = t.challenged,
              outcome = CASE WHEN t.challenger > t.challenged THEN 'challenger'
                             WHEN t.challenger < t.challenged THEN 'challenged'
                             ELSE 'draw' END
         FROM (SELECT totals.id,
                      LEAST(COALESCE(SUM(p.distance_meters) FILTER (WHERE p.side = 'challenger'), 0), ${DISTANCE_MAX_SQL})::integer AS challenger,
                      LEAST(COALESCE(SUM(p.distance_meters) FILTER (WHERE p.side = 'challenged'), 0), ${DISTANCE_MAX_SQL})::integer AS challenged
                 FROM duels totals
                 LEFT JOIN duel_participants p ON p.duel_id = totals.id AND p.confirmed_at IS NOT NULL
                WHERE totals.id = ANY($1::uuid[])
                GROUP BY totals.id) t
        WHERE d.id = t.id AND d.status = 'active'
        RETURNING d.id, d.challenger_team_id, d.challenged_team_id, d.participant_count, d.outcome,
                  d.challenger_distance_meters, d.challenged_distance_meters, d.awards_points`,
      [duelIds, at],
    );
    // Points d'équipe (#199) : calculés par le core depuis l'issue figée, une ligne par côté.
    const awards = closed
      .filter((row) => row.awards_points)
      .flatMap((row) => {
        const points = duelPoints(
          row.outcome,
          { challenger: row.challenger_distance_meters, challenged: row.challenged_distance_meters },
          row.participant_count,
        );
        return [
          { duelId: row.id, teamId: row.challenger_team_id, side: 'challenger', points: points.challenger },
          { duelId: row.id, teamId: row.challenged_team_id, side: 'challenged', points: points.challenged },
        ];
      });
    if (awards.length > 0) {
      await client.query(
        `INSERT INTO team_duel_points (duel_id, team_id, side, points, awarded_at)
         SELECT duel_id, team_id, side, points, $5
           FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::int[]) AS t(duel_id, team_id, side, points)
         ON CONFLICT DO NOTHING`,
        [
          awards.map((award) => award.duelId),
          awards.map((award) => award.teamId),
          awards.map((award) => award.side),
          awards.map((award) => award.points),
          at,
        ],
      );
    }
    await client.query(
      `INSERT INTO notifications (player_id, type, dedupe_key, payload)
       SELECT p.player_id, 'duel_closed', p.duel_id::text, jsonb_build_object('duelId', p.duel_id)
         FROM duel_participants p
        WHERE p.duel_id = ANY($1::uuid[]) AND p.confirmed_at IS NOT NULL
       ON CONFLICT DO NOTHING`,
      [duelIds],
    );
  }

  /**
   * Passage périodique : un lot borné de chaque sorte, par les index partiels, en sautant les
   * duels qu'une autre instance règle déjà.
   */
  private async lockDueBatch(client: PoolClient, at: Date, cutoff: Date): Promise<DuelSettlement> {
    const { rows: overdue } = await client.query<{ id: string }>(
      `SELECT id FROM duels
        WHERE status IN ('proposed', 'preparing') AND pending_until <= $1
        ORDER BY pending_until, id
        LIMIT $2
          FOR UPDATE SKIP LOCKED`,
      [at, DUEL_SETTLE_BATCH_SIZE],
    );
    const { rows: closing } = await client.query<{ id: string }>(
      `SELECT id FROM duels
        WHERE status = 'active' AND sync_ends_at <= $1
        ORDER BY sync_ends_at, id
        LIMIT $2
          FOR UPDATE SKIP LOCKED`,
      [cutoff, DUEL_SETTLE_BATCH_SIZE],
    );
    return { cancelledIds: overdue.map((row) => row.id), closedIds: closing.map((row) => row.id) };
  }

  /**
   * Lecture d'un duel échu : attend le verrou (pas de `SKIP LOCKED`), puis relit le statut ;
   * une clôture en cours est alors trouvée faite et le duel n'est plus sélectionné.
   */
  private async lockDueDuels(
    client: PoolClient,
    duelIds: readonly string[],
    at: Date,
    cutoff: Date,
  ): Promise<DuelSettlement> {
    const ids = duelIds.filter(isUuid);
    if (ids.length === 0) return { cancelledIds: [], closedIds: [] };
    const { rows } = await client.query<{ id: string; status: DuelStatus }>(
      `SELECT id, status FROM duels
        WHERE id = ANY($1::uuid[])
          AND ((status IN ('proposed', 'preparing') AND pending_until <= $2)
               OR (status = 'active' AND sync_ends_at <= $3))
        ORDER BY id
          FOR UPDATE`,
      [ids, at, cutoff],
    );
    return {
      cancelledIds: rows.filter((row) => row.status !== 'active').map((row) => row.id),
      closedIds: rows.filter((row) => row.status === 'active').map((row) => row.id),
    };
  }

  /** Lectures du même instantané : effectifs et score de chaque duel, en deux requêtes. */
  private async readings(db: Db, viewerId: string, rows: readonly ReadingRow[]): Promise<DuelReading[]> {
    if (rows.length === 0) return [];
    const { rows: counts } = await db.query<CountRow>(
      `SELECT duel_id, side, count(*)::int AS selected, count(confirmed_at)::int AS confirmed
         FROM duel_participants
        WHERE duel_id = ANY($1::uuid[])
        GROUP BY duel_id, side`,
      [rows.map((row) => row.id)],
    );
    const activeIds = rows.filter((row) => row.status === 'active').map((row) => row.id);
    const scores =
      activeIds.length === 0
        ? []
        : (
            await db.query<ScoreRow>(
              `SELECT p.duel_id, p.side,
                      LEAST(COALESCE(SUM(a.distance_meters), 0), ${DISTANCE_MAX_SQL})::integer AS distance_meters,
                      LEAST(COALESCE(SUM(a.distance_meters) FILTER (WHERE p.player_id = $2), 0), ${DISTANCE_MAX_SQL})::integer AS viewer_meters
                 FROM duels d
                 JOIN duel_participants p ON p.duel_id = d.id AND p.confirmed_at IS NOT NULL
                 LEFT JOIN activities a ON ${DUEL_ELIGIBLE_ACTIVITY_SQL}
                WHERE d.id = ANY($1::uuid[]) AND d.status = 'active'
                GROUP BY p.duel_id, p.side`,
              [activeIds, viewerId],
            )
          ).rows;

    return rows.flatMap((row) => {
      const reading = this.toReading(row, viewerId, counts, scores);
      return reading ? [reading] : [];
    });
  }

  private toReading(
    row: ReadingRow,
    viewerId: string,
    counts: readonly CountRow[],
    scores: readonly ScoreRow[],
  ): DuelReading | null {
    const duel = toDuel(row);
    const memberSide = row.viewer_team_id === null ? null : sideOfTeam(row, row.viewer_team_id);
    const viewerSide = row.viewer_side ?? memberSide;
    if (viewerSide === null) return null;

    const viewerParticipant: DuelParticipant | null =
      row.viewer_side !== null && row.viewer_selected_at !== null
        ? {
            duelId: row.id,
            playerId: viewerId,
            side: row.viewer_side,
            selectedAt: row.viewer_selected_at,
            confirmedAt: row.viewer_confirmed_at,
            distanceMeters: row.viewer_distance_meters,
          }
        : null;

    const sideCounts = (side: DuelSide): DuelSideCounts => {
      const count = counts.find((candidate) => candidate.duel_id === row.id && candidate.side === side);
      return { selected: count?.selected ?? 0, confirmed: count?.confirmed ?? 0 };
    };

    return {
      duel,
      teams: {
        challenger: {
          id: row.challenger_team_id,
          name: row.challenger_name,
          avatarUrl: teamAvatarPath(row.challenger_team_id, row.challenger_avatar_updated_at),
        },
        challenged: {
          id: row.challenged_team_id,
          name: row.challenged_name,
          avatarUrl: teamAvatarPath(row.challenged_team_id, row.challenged_avatar_updated_at),
        },
      },
      viewerSide,
      viewerRole: memberSide === viewerSide ? row.viewer_role : null,
      viewerParticipant,
      counts: { challenger: sideCounts('challenger'), challenged: sideCounts('challenged') },
      distances: this.distances(duel, viewerParticipant, scores),
    };
  }

  /** Calculées pendant `active` (constante d'éligibilité), figées après la clôture, sinon `null`. */
  private distances(
    duel: Duel,
    viewer: DuelParticipant | null,
    scores: readonly ScoreRow[],
  ): DuelDistances | null {
    const confirmedViewer = viewer !== null && viewer.confirmedAt !== null ? viewer : null;
    if (duel.status === 'active') {
      const score = (side: DuelSide) =>
        scores.find((candidate) => candidate.duel_id === duel.id && candidate.side === side);
      return {
        challenger: score('challenger')?.distance_meters ?? 0,
        challenged: score('challenged')?.distance_meters ?? 0,
        viewer: confirmedViewer && (score(confirmedViewer.side)?.viewer_meters ?? 0),
      };
    }
    if (duel.status === 'closed' && duel.result !== null) {
      return {
        challenger: duel.result.challengerDistanceMeters,
        challenged: duel.result.challengedDistanceMeters,
        viewer: confirmedViewer && confirmedViewer.distanceMeters,
      };
    }
    return null;
  }

  /** Sélection d'un côté, si le lecteur est membre de l'équipe de son côté ; joueurs masqués écartés. */
  private async lineup(
    db: Db,
    reading: DuelReading,
    viewerId: string,
    hiddenIds: readonly string[],
    side: DuelReading['viewerSide'],
  ): Promise<DuelLineupEntry[] | null> {
    if (reading.viewerRole === null) return null;
    const { rows } = await db.query<LineupRow>(
      `SELECT ${PUBLIC_COLUMNS}, dp.confirmed_at AS lineup_confirmed_at
         FROM duel_participants dp
         JOIN players p ON p.id = dp.player_id
        WHERE dp.duel_id = $1 AND dp.side = $2
          AND (p.id = $3 OR (${visibleAccountSql('p')} AND NOT (p.id = ANY($4::uuid[]))))
        ORDER BY lower(p.username), p.id`,
      [reading.duel.id, side, viewerId, hiddenIds.filter(isUuid)],
    );
    return rows.map((row) => ({ player: toPublicPlayer(row), confirmedAt: row.lineup_confirmed_at }));
  }

  /**
   * Verrouille les deux équipes du duel (par `id` croissant), puis le duel, et le relit. Les
   * équipes d'un duel ne changent jamais : les lire d'abord sans verrou est sans risque.
   */
  private async lockDuel(client: PoolClient, duelId: string): Promise<LockedDuel | null> {
    if (!isUuid(duelId)) return null;
    const { rows: pairs } = await client.query<{ challenger_team_id: string; challenged_team_id: string }>(
      'SELECT challenger_team_id, challenged_team_id FROM duels WHERE id = $1',
      [duelId],
    );
    const [pair] = pairs;
    if (!pair) return null;

    const teams = await this.lockTeams(client, [pair.challenger_team_id, pair.challenged_team_id]);
    const { rows } = await client.query<DuelRow>(`SELECT ${DUEL_COLUMNS} FROM duels d WHERE d.id = $1 FOR UPDATE OF d`, [
      duelId,
    ]);
    const [row] = rows;
    const challenger = teams.get(pair.challenger_team_id);
    const challenged = teams.get(pair.challenged_team_id);
    if (!row || !challenger || !challenged) return null;
    return { duel: toDuel(row), teamNames: { challenger: challenger.name, challenged: challenged.name } };
  }

  /** Verrou des équipes par `id` croissant : l'ordre partagé par toutes les écritures. */
  private async lockTeams(client: PoolClient, teamIds: readonly string[]): Promise<Map<string, LockedTeam>> {
    const { rows } = await client.query<LockedTeam>(
      'SELECT id, name, closed_at FROM teams WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [teamIds],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Appartenance et participation, relues sous les verrous ; `null` sans accès au duel. */
  private async actorOf(client: PoolClient, duel: Duel, playerId: string): Promise<Actor | null> {
    if (!isUuid(playerId)) return null;
    const { rows: members } = await client.query<{ team_id: string; role: TeamRole }>(
      'SELECT team_id, role FROM team_members WHERE player_id = $1 AND team_id IN ($2, $3)',
      [playerId, duel.challengerTeamId, duel.challengedTeamId],
    );
    const { rows: participants } = await client.query<{ side: DuelSide }>(
      'SELECT side FROM duel_participants WHERE duel_id = $1 AND player_id = $2',
      [duel.id, playerId],
    );
    const [member] = members;
    const [participant] = participants;
    if (!member && !participant) return null;
    return {
      memberSide: member ? (member.team_id === duel.challengerTeamId ? 'challenger' : 'challenged') : null,
      role: member?.role ?? null,
      participantSide: participant?.side ?? null,
    };
  }

  /**
   * Confirmation ou retrait, dans l'ordre des refus du port : accès, préparation en cours, puis
   * sélection et appartenance à l'équipe de ce côté. `null` : le joueur peut agir.
   */
  private async checkSelectedPlayer(
    client: PoolClient,
    request: DuelPlayerRequest,
  ): Promise<DuelConfirmationRefusal | null> {
    const locked = await this.lockDuel(client, request.duelId);
    const actor = locked && (await this.actorOf(client, locked.duel, request.playerId));
    if (!locked || !actor) return 'not-found';
    if (deriveDuelState(locked.duel, request.at).status !== 'preparing') return 'not-preparing';
    if (actor.participantSide === null || actor.memberSide !== actor.participantSide) return 'not-selected';
    return null;
  }

  private async roleIn(client: PoolClient, playerId: string, teamId: string): Promise<TeamRole | null> {
    const { rows } = await client.query<{ role: TeamRole }>(
      'SELECT role FROM team_members WHERE player_id = $1 AND team_id = $2',
      [playerId, teamId],
    );
    return rows[0]?.role ?? null;
  }

  private async captainOf(client: PoolClient, teamId: string): Promise<string | null> {
    const { rows } = await client.query<{ player_id: string }>(
      `SELECT player_id FROM team_members WHERE team_id = $1 AND role = 'captain'`,
      [teamId],
    );
    return rows[0]?.player_id ?? null;
  }

  /**
   * Blocage, dans un sens ou l'autre, entre un membre actuel de chaque équipe (comptes
   * sanctionnés compris), comme la recherche d'adversaires de `PgTeamRepository`.
   */
  private async teamsBlocked(client: PoolClient, teamA: string, teamB: string): Promise<boolean> {
    const { rows } = await client.query<{ blocked: boolean }>(
      `WITH ours AS (
         SELECT player_id FROM team_members WHERE team_id = $1
       ),
       blocked AS (
         SELECT b.blocked_id AS player_id FROM player_blocks b JOIN ours o ON b.blocker_id = o.player_id
         UNION
         SELECT b.blocker_id FROM player_blocks b JOIN ours o ON b.blocked_id = o.player_id
       )
       SELECT EXISTS (
         SELECT 1 FROM team_members theirs
           JOIN blocked ON blocked.player_id = theirs.player_id
          WHERE theirs.team_id = $2
       ) AS blocked`,
      [teamA, teamB],
    );
    return rows[0]?.blocked ?? false;
  }

  /** Membres visibles du capitaine : non sanctionnés et hors `hiddenIds`, lui compris. */
  private async visibleMemberIds(
    client: PoolClient,
    teamId: string,
    captainId: string,
    hiddenIds: readonly string[],
  ): Promise<string[]> {
    const { rows } = await client.query<{ player_id: string }>(
      `SELECT m.player_id
         FROM team_members m
         JOIN players p ON p.id = m.player_id
        WHERE m.team_id = $1
          AND (m.player_id = $2 OR (${visibleAccountSql('p')} AND NOT (m.player_id = ANY($3::uuid[]))))`,
      [teamId, captainId, hiddenIds.filter(isUuid)],
    );
    return rows.map((row) => row.player_id);
  }

  /** Lecture cohérente : toutes les requêtes voient le même instantané. */
  private async snapshot<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction<T>(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return { commit: await read(client) };
    });
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<Outcome<T>>): Promise<T> {
    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query('BEGIN');
      const outcome = await work(client);
      if ('commit' in outcome) {
        await client.query('COMMIT');
        return outcome.commit;
      }
      await client.query('ROLLBACK');
      return outcome.rollback;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }
}
