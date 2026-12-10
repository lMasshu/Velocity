import { useId, useMemo, useState } from "react";
import type {
  DuelDetailDto,
  MyTeamDto,
  TeamPlayerDto,
  TeamRole,
} from "../../../services/teamsDto";
import PlayerAvatar from "../../../components/PlayerAvatar";
import { teamRoleLabel } from "../teamFormat";
import { formatSelectionCount } from "./duelFormat";

export interface DuelSelectionEditorProps {
  id: string;
  /** Duel en préparation dont je suis capitaine d'un côté. */
  duel: DuelDetailDto;
  /** Mon équipe : ses membres visibles sont les joueurs sélectionnables. */
  team: MyTeamDto;
  /** Enregistrement en cours. */
  pending: boolean;
  /** Nouvelle sélection complète de mon côté, dans l'ordre des membres. */
  onSave: (playerIds: string[]) => void;
  onCancel: () => void;
}

interface Candidate {
  player: TeamPlayerDto;
  role: TeamRole;
  isMe: boolean;
  confirmed: boolean;
}

/**
 * Membres sélectionnables : les membres visibles de l'équipe, capitaine en tête, puis un
 * joueur de la sélection que la liste des membres, plus ancienne, n'aurait pas encore.
 */
function selectionCandidates(
  team: MyTeamDto,
  duel: DuelDetailDto,
): Candidate[] {
  const lineup = duel.lineup ?? [];
  const confirmed = new Set(
    lineup.filter((entry) => entry.confirmed).map((entry) => entry.player.id),
  );
  const members = [...team.members].sort(
    (a, b) => Number(b.role === "captain") - Number(a.role === "captain"),
  );
  const memberIds = new Set(members.map((member) => member.player.id));

  return [
    ...members.map((member) => ({
      player: member.player,
      role: member.role,
      isMe: member.isMe,
      confirmed: confirmed.has(member.player.id),
    })),
    ...lineup
      .filter((entry) => !memberIds.has(entry.player.id))
      .map((entry): Candidate => ({
        player: entry.player,
        role: "member",
        isMe: false,
        confirmed: entry.confirmed,
      })),
  ];
}

/**
 * Sélection de mon côté par le capitaine, pendant la préparation : au plus
 * `participantCount` membres, le capitaine compris s'il participe. Un joueur retiré perd sa
 * confirmation ; chaque joueur ajouté devra confirmer lui-même.
 */
export default function DuelSelectionEditor({
  id,
  duel,
  team,
  pending,
  onSave,
  onCancel,
}: DuelSelectionEditorProps) {
  const countId = useId();
  const candidates = useMemo(
    () => selectionCandidates(team, duel),
    [team, duel],
  );
  const initial = useMemo(
    () => (duel.lineup ?? []).map((entry) => entry.player.id),
    [duel.lineup],
  );
  const limit = duel.participantCount;
  // Première sélection d'une équipe qui tient entière dans le duel : tout le monde est coché,
  // le capitaine n'a plus qu'à enregistrer (ou à décocher un absent).
  const [selected, setSelected] = useState<ReadonlySet<string>>(() =>
    initial.length === 0 && candidates.length <= limit
      ? new Set(candidates.map((candidate) => candidate.player.id))
      : new Set(initial),
  );
  const full = selected.size >= limit;
  const unchanged =
    selected.size === initial.length &&
    initial.every((playerId) => selected.has(playerId));

  const toggle = (playerId: string, checked: boolean) => {
    if (pending) return;

    setSelected((previous) => {
      const next = new Set(previous);
      if (checked && next.size < limit) next.add(playerId);
      if (!checked) next.delete(playerId);
      return next;
    });
  };

  const save = () => {
    if (pending || unchanged) return;

    onSave(
      candidates
        .map((candidate) => candidate.player.id)
        .filter((playerId) => selected.has(playerId)),
    );
  };

  return (
    <fieldset id={id} className="sq-duel-selection" aria-describedby={countId}>
      <legend className="sq-duel-block-title">
        Participants de ton équipe
      </legend>
      <p id={countId} className="sq-team-hint">
        Sélection : {formatSelectionCount(selected.size, limit)}.
        {full && " Retire un joueur pour en choisir un autre."}
      </p>

      <ul className="sq-duel-candidates" role="list">
        {candidates.map((candidate) => {
          const inputId = `${id}-${candidate.player.id}`;
          const checked = selected.has(candidate.player.id);
          return (
            <li key={candidate.player.id} className="sq-duel-candidate">
              <input
                id={inputId}
                type="checkbox"
                checked={checked}
                disabled={!checked && full}
                onChange={(event) =>
                  toggle(candidate.player.id, event.target.checked)
                }
              />
              <label htmlFor={inputId} className="sq-duel-candidate-label">
                <PlayerAvatar
                  username={candidate.player.username}
                  avatarUrl={candidate.player.avatarUrl}
                  frame={candidate.player.equippedFrame}
                  className="sq-team-avatar"
                />
                {/* Les espaces entre blocs ne s'affichent pas (flex), mais séparent les
                    mots du nom lu par les lecteurs d'écran : « Alex (toi) Capitaine ». */}
                <span className="sq-team-player-text">
                  <span className="sq-team-player-name">
                    <span className="sq-team-player-username">
                      {candidate.player.username}
                    </span>{" "}
                    {candidate.isMe && (
                      <span className="sq-team-me">(toi)</span>
                    )}
                  </span>{" "}
                  <span className="sq-team-player-meta">
                    {teamRoleLabel(candidate.role)}
                    {candidate.confirmed && " · a confirmé"}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <p className="sq-team-hint">
        Un joueur retiré perd sa confirmation. Chaque joueur ajouté confirme
        lui-même sa participation.
      </p>

      <div className="sq-team-actions">
        <button
          type="button"
          className="sq-button-primary sq-team-button"
          aria-disabled={pending || unchanged}
          onClick={save}
        >
          {pending ? "Enregistrement…" : "Enregistrer la sélection"}
        </button>
        <button
          type="button"
          className="sq-button-secondary sq-team-button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onCancel();
          }}
        >
          Annuler
        </button>
      </div>
    </fieldset>
  );
}
