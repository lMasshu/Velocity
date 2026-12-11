import { mailOutline } from "ionicons/icons";
import { useCallback, useId, useRef, useState } from "react";
import { apiClient, ApiError } from "../../services/apiClient";
import { formatRelativeTime } from "../../services/relativeTime";
import { teamErrorCode, teamErrorMessage } from "./teamErrors";
import type {
  MyTeamDto,
  ReceivedTeamInvitationDto,
} from "../../services/teamsDto";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import PlayerAvatar from "../../components/PlayerAvatar";
import { formatMemberCount, teamSportLabel } from "./teamFormat";
import { useTeamResource } from "./useTeamResource";

export interface ReceivedTeamInvitationsProps {
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est chargé. */
  active: boolean;
  /** Invitation acceptée : je fais désormais partie de cette équipe. */
  onJoined: (team: MyTeamDto) => void;
  /** J'ai déjà une équipe (créée ou rejointe ailleurs) : l'écran la recharge. */
  onAlreadyInTeam: (message: string) => void;
}

type Answer = "accept" | "decline";

/**
 * Invitations reçues, pour un joueur sans équipe. Cette liste fait foi, que la notification
 * soit arrivée ou non. Accepter annule les autres invitations côté API.
 */
export default function ReceivedTeamInvitations({
  active,
  onJoined,
  onAlreadyInTeam,
}: ReceivedTeamInvitationsProps) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getReceivedTeamInvitations(signal),
    [],
  );
  const { resource, reload, setData } = useTeamResource(load, active);
  const [pending, setPending] = useState<{
    id: string;
    answer: Answer;
  } | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const invitations = resource.status === "ready" ? resource.data : [];

  /** Réessai : son bouton disparaît avec l'erreur, le focus reste dans la section. */
  const retry = () => {
    reload();
    sectionRef.current?.focus();
  };

  /** Retire une invitation de la liste ; le focus passe à la section, son bouton a disparu. */
  const removeInvitation = (invitationId: string) => {
    setData(invitations.filter((invitation) => invitation.id !== invitationId));
    sectionRef.current?.focus();
  };

  const answer = async (
    invitation: ReceivedTeamInvitationDto,
    choice: Answer,
  ) => {
    if (pending) return;

    const teamName = invitation.team.name;
    setPending({ id: invitation.id, answer: choice });
    setMessage(null);
    try {
      if (choice === "accept") {
        onJoined(await apiClient.acceptTeamInvitation(invitation.id));
        return;
      }
      await apiClient.declineTeamInvitation(invitation.id);
      removeInvitation(invitation.id);
      setMessage({
        text: `Invitation de l’équipe ${teamName} refusée.`,
        error: false,
      });
    } catch (error) {
      const fallback =
        choice === "accept"
          ? `Impossible de rejoindre l’équipe ${teamName}. Réessaie.`
          : `Impossible de refuser l’invitation de l’équipe ${teamName}. Réessaie.`;
      const text = teamErrorMessage(error, fallback);
      if (teamErrorCode(error) === "ALREADY_IN_TEAM") {
        onAlreadyInTeam(text);
        return;
      }
      // Invitation annulée, équipe fermée ou capitaine masqué entre-temps : elle disparaît.
      if (error instanceof ApiError && error.status === 404) {
        removeInvitation(invitation.id);
      }
      setMessage({ text, error: true });
    } finally {
      setPending(null);
    }
  };

  const now = new Date();

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-team-section"
      aria-labelledby={titleId}
    >
      <FriendsSectionHeading
        id={titleId}
        icon={mailOutline}
        title="Invitations reçues"
        subtitle="Les équipes qui veulent te compter parmi leurs membres"
      />

      {resource.status === "loading" && (
        <p className="sq-team-status" role="status">
          Chargement des invitations…
        </p>
      )}

      {resource.status === "failed" && (
        <div className="sq-team-error" role="alert">
          <p>Impossible de charger tes invitations.</p>
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {resource.status === "ready" && invitations.length === 0 && (
        <p className="sq-team-empty">Aucune invitation pour le moment.</p>
      )}

      {invitations.length > 0 && (
        <ul
          className="sq-team-list"
          role="list"
          aria-label="Invitations reçues"
        >
          {invitations.map((invitation) => {
            const { team, inviter } = invitation;
            const isPending = pending?.id === invitation.id;
            return (
              <li key={invitation.id} className="sq-team-row">
                <PlayerAvatar username={team.name} className="sq-team-avatar" />
                <div className="sq-team-row-body">
                  <span className="sq-team-player-name">
                    <span className="sq-team-player-username">{team.name}</span>
                  </span>
                  <span className="sq-team-player-meta">
                    {formatMemberCount(team.memberCount)} ·{" "}
                    {teamSportLabel(team.sport)} cette semaine
                  </span>
                  <span className="sq-team-player-meta">
                    Invitation de {inviter.username} ·{" "}
                    {formatRelativeTime(invitation.createdAt, now)}
                  </span>
                  <div className="sq-team-actions">
                    <button
                      type="button"
                      className="sq-button-primary sq-team-button"
                      aria-disabled={pending !== null}
                      aria-label={`Accepter l’invitation de l’équipe ${team.name}`}
                      onClick={() => void answer(invitation, "accept")}
                    >
                      {isPending && pending?.answer === "accept"
                        ? "Adhésion…"
                        : "Accepter"}
                    </button>
                    <button
                      type="button"
                      className="sq-button-secondary sq-team-button"
                      aria-disabled={pending !== null}
                      aria-label={`Refuser l’invitation de l’équipe ${team.name}`}
                      onClick={() => void answer(invitation, "decline")}
                    >
                      Refuser
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {message && (
        <p
          className={
            message.error ? "sq-team-error" : "sq-team-status is-success"
          }
          role={message.error ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
