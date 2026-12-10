import { personAddOutline } from "ionicons/icons";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  apiClient,
  ApiError,
  type SearchedPlayerDto,
} from "../../services/apiClient";
import { formatRelativeTime } from "../../services/relativeTime";
import { teamErrorCode, teamErrorMessage } from "./teamErrors";
import type { MyTeamDto, SentTeamInvitationDto } from "../../services/teamsDto";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import { formatTeamLevel } from "./teamFormat";
import TeamPlayerIdentity from "./TeamPlayerIdentity";
import { useTeamResource } from "./useTeamResource";

/** Délai avant d'interroger l'API pendant la frappe, comme la recherche de la page Amis. */
export const INVITE_SEARCH_DEBOUNCE_MS = 250;
/** Joueurs proposés sous le champ de recherche. */
export const INVITE_SEARCH_LIMIT = 8;

export interface TeamInvitePlayersProps {
  team: MyTeamDto;
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est chargé. */
  active: boolean;
  /** Équipe quittée, rôle perdu ou membre arrivé entre-temps : l'écran la recharge. */
  onTeamChanged: (notice?: string) => void;
}

interface Message {
  text: string;
  error: boolean;
}

/**
 * Capitaine : invite des joueurs trouvés par leur pseudo et suit ses invitations en attente.
 * La recherche de l'en-tête de la page Amis reste celle du suivi.
 */
export default function TeamInvitePlayers({
  team,
  active,
  onTeamChanged,
}: TeamInvitePlayersProps) {
  const titleId = useId();
  const searchId = useId();
  const sentTitleId = useId();
  const sentRef = useRef<HTMLElement>(null);
  const loadSent = useCallback(
    (signal: AbortSignal) => apiClient.getSentTeamInvitations(signal),
    [],
  );
  const {
    resource: sent,
    reload: reloadSent,
    setData: setSent,
  } = useTeamResource(loadSent, active);
  const [query, setQuery] = useState("");
  /** Résultats de la dernière recherche aboutie, avec le texte cherché. */
  const [matches, setMatches] = useState<{
    query: string;
    players: SearchedPlayerDto[];
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  /** Action en cours : `invite:<joueur>` ou `cancel:<invitation>`. */
  const [pending, setPending] = useState<string | null>(null);
  const [searchMessage, setSearchMessage] = useState<Message | null>(null);
  const [sentMessage, setSentMessage] = useState<Message | null>(null);

  const trimmedQuery = query.trim();
  const sentInvitations = useMemo(
    () => (sent.status === "ready" ? sent.data : []),
    [sent],
  );
  const memberIds = useMemo(
    () => new Set(team.members.map((member) => member.player.id)),
    [team.members],
  );
  const invitedIds = useMemo(
    () => new Set(sentInvitations.map((invitation) => invitation.player.id)),
    [sentInvitations],
  );

  // Propositions sous le champ, après une courte pause de frappe. Page quittée : les
  // résultats restent affichés et la recherche reprend au retour.
  useEffect(() => {
    if (!trimmedQuery) {
      setMatches(null);
      setSearching(false);
      return;
    }
    if (!active) return;

    let cancelled = false;
    setSearching(true);
    setSearchFailed(false);
    const timer = setTimeout(() => {
      apiClient
        .searchPlayers(trimmedQuery, INVITE_SEARCH_LIMIT)
        .then(
          (players) => {
            if (!cancelled) setMatches({ query: trimmedQuery, players });
          },
          () => {
            if (cancelled) return;
            // Les résultats d'une recherche précédente ne répondent pas à celle-ci.
            setMatches(null);
            setSearchFailed(true);
          },
        )
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, INVITE_SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, trimmedQuery]);

  const invite = async (player: SearchedPlayerDto) => {
    if (pending) return;

    setPending(`invite:${player.id}`);
    setSearchMessage(null);
    try {
      const invitation = await apiClient.inviteToTeam(player.id);
      if (sent.status === "ready") {
        setSent([
          invitation,
          ...sentInvitations.filter((other) => other.id !== invitation.id),
        ]);
      } else {
        reloadSent();
      }
      setSearchMessage({
        text: `Invitation envoyée à ${player.username}.`,
        error: false,
      });
    } catch (error) {
      const text = teamErrorMessage(
        error,
        `Impossible d’inviter ${player.username}. Réessaie.`,
      );
      const code = teamErrorCode(error);
      if (code === "NO_TEAM" || code === "NOT_CAPTAIN") {
        onTeamChanged(text);
        return;
      }
      if (code === "ALREADY_INVITED") reloadSent();
      if (code === "ALREADY_MEMBER") onTeamChanged();
      setSearchMessage({ text, error: true });
    } finally {
      setPending(null);
    }
  };

  /** Retire une invitation de la liste ; le focus passe à la liste, son bouton a disparu. */
  const removeSent = (invitationId: string) => {
    setSent(
      sentInvitations.filter((invitation) => invitation.id !== invitationId),
    );
    sentRef.current?.focus();
  };

  const cancel = async (invitation: SentTeamInvitationDto) => {
    if (pending) return;

    const { username } = invitation.player;
    setPending(`cancel:${invitation.id}`);
    setSentMessage(null);
    try {
      await apiClient.cancelTeamInvitation(invitation.id);
      removeSent(invitation.id);
      setSentMessage({
        text: `Invitation envoyée à ${username} annulée.`,
        error: false,
      });
    } catch (error) {
      const text = teamErrorMessage(
        error,
        `Impossible d’annuler l’invitation envoyée à ${username}. Réessaie.`,
      );
      const code = teamErrorCode(error);
      if (code === "NO_TEAM" || code === "NOT_CAPTAIN") {
        onTeamChanged(text);
        return;
      }
      // Invitation acceptée, refusée ou annulée entre-temps : elle disparaît de la liste.
      if (error instanceof ApiError && error.status === 404) {
        removeSent(invitation.id);
      }
      setSentMessage({ text, error: true });
    } finally {
      setPending(null);
    }
  };

  const now = new Date();

  const renderInviteAction = (player: SearchedPlayerDto) => {
    if (memberIds.has(player.id)) {
      return <span className="sq-team-row-note">Déjà membre</span>;
    }
    // Même bouton avant et après l'envoi : le focus y reste, il devient inactif.
    const invited = invitedIds.has(player.id);
    const sending = pending === `invite:${player.id}`;
    return (
      <button
        type="button"
        className={`sq-team-button ${invited ? "sq-button-secondary" : "sq-button-primary"}`}
        aria-disabled={invited || pending !== null}
        aria-label={
          invited
            ? `Invitation envoyée à ${player.username}`
            : `Inviter ${player.username}`
        }
        onClick={() => {
          if (!invited) void invite(player);
        }}
      >
        {invited ? "Invitation envoyée" : sending ? "Envoi…" : "Inviter"}
      </button>
    );
  };

  return (
    <section className="sq-team-card" aria-labelledby={titleId}>
      <FriendsSectionHeading
        id={titleId}
        icon={personAddOutline}
        title="Inviter des joueurs"
        subtitle="Ils rejoignent l’équipe en acceptant ton invitation"
      />

      <div className="sq-team-field">
        <label className="sq-team-field-label" htmlFor={searchId}>
          Rechercher un joueur à inviter
        </label>
        <input
          id={searchId}
          className="sq-team-input"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Pseudo du joueur"
          maxLength={40}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {trimmedQuery !== "" && searching && matches === null && (
        <p className="sq-team-status" role="status">
          Recherche…
        </p>
      )}

      {trimmedQuery !== "" && searchFailed && (
        <p className="sq-team-error" role="alert">
          Recherche impossible pour le moment.
        </p>
      )}

      {trimmedQuery !== "" &&
        matches !== null &&
        matches.players.length === 0 && (
          <p className="sq-team-status" role="status">
            Aucun joueur ne correspond à « {matches.query} ».
          </p>
        )}

      {trimmedQuery !== "" &&
        matches !== null &&
        matches.players.length > 0 && (
          <ul className="sq-team-list" role="list" aria-label="Joueurs trouvés">
            {matches.players.map((player) => (
              <li key={player.id} className="sq-team-row">
                <TeamPlayerIdentity
                  player={player}
                  meta={formatTeamLevel(player.level)}
                  linked
                />
                {renderInviteAction(player)}
              </li>
            ))}
          </ul>
        )}

      {searchMessage && (
        <p
          className={
            searchMessage.error ? "sq-team-error" : "sq-team-status is-success"
          }
          role={searchMessage.error ? "alert" : "status"}
        >
          {searchMessage.text}
        </p>
      )}

      <section
        ref={sentRef}
        tabIndex={-1}
        className="sq-team-subsection"
        aria-labelledby={sentTitleId}
      >
        <h3 id={sentTitleId} className="sq-team-subtitle">
          Invitations envoyées
        </h3>

        {sent.status === "loading" && (
          <p className="sq-team-status" role="status">
            Chargement des invitations envoyées…
          </p>
        )}

        {sent.status === "failed" && (
          <div className="sq-team-error" role="alert">
            <p>Impossible de charger les invitations envoyées.</p>
            <button
              type="button"
              className="sq-button-secondary sq-team-button"
              onClick={() => {
                // Le bouton disparaît avec l'erreur : le focus reste dans la liste.
                reloadSent();
                sentRef.current?.focus();
              }}
            >
              Réessayer
            </button>
          </div>
        )}

        {sent.status === "ready" && sentInvitations.length === 0 && (
          <p className="sq-team-empty">Aucune invitation en attente.</p>
        )}

        {sentInvitations.length > 0 && (
          <ul
            className="sq-team-list"
            role="list"
            aria-label="Invitations en attente"
          >
            {sentInvitations.map((invitation) => (
              <li key={invitation.id} className="sq-team-row">
                <TeamPlayerIdentity
                  player={invitation.player}
                  meta={`Envoyée · ${formatRelativeTime(invitation.createdAt, now)}`}
                  linked
                />
                <button
                  type="button"
                  className="sq-button-secondary sq-team-button"
                  aria-disabled={pending !== null}
                  aria-label={`Annuler l’invitation envoyée à ${invitation.player.username}`}
                  onClick={() => void cancel(invitation)}
                >
                  Annuler
                </button>
              </li>
            ))}
          </ul>
        )}

        {sentMessage && (
          <p
            className={
              sentMessage.error ? "sq-team-error" : "sq-team-status is-success"
            }
            role={sentMessage.error ? "alert" : "status"}
          >
            {sentMessage.text}
          </p>
        )}
      </section>
    </section>
  );
}
