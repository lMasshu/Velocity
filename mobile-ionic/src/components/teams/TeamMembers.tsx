import { IonActionSheet, IonAlert, IonIcon } from "@ionic/react";
import { ellipsisVertical, peopleOutline } from "ionicons/icons";
import { useId, useMemo, useRef, useState } from "react";
import { apiClient, ApiError } from "../../services/apiClient";
import { teamErrorCode, teamErrorMessage } from "../../services/teamErrors";
import type { MyTeamDto, TeamMemberDto } from "../../services/teamsDto";
import FriendsSectionHeading from "../FriendsSectionHeading";
import {
  formatMemberCount,
  formatTeamLevel,
  teamRoleLabel,
} from "./teamFormat";
import TeamPlayerIdentity from "./TeamPlayerIdentity";

export interface TeamMembersProps {
  team: MyTeamDto;
  /** Rôle transmis ou membre retiré : l'écran relit l'équipe et le classement. */
  onRosterChanged: () => void;
  /** Équipe quittée ou rôle perdu entre-temps : l'écran la recharge. */
  onTeamChanged: (notice?: string) => void;
}

type MemberAction = "transfer" | "remove";

interface PendingConfirmation {
  action: MemberAction;
  member: TeamMemberDto;
}

/** Capitaine en tête ; l'ordre de l'API (pseudo, puis identifiant) est gardé pour les autres. */
function captainFirst(members: TeamMemberDto[]): TeamMemberDto[] {
  return [...members].sort(
    (a, b) => Number(b.role === "captain") - Number(a.role === "captain"),
  );
}

function confirmationTexts(confirmation: PendingConfirmation) {
  const { username } = confirmation.member.player;
  return confirmation.action === "transfer"
    ? {
        header: `Transmettre le rôle à ${username} ?`,
        message: `${username} deviendra capitaine de l’équipe et tu en resteras membre.`,
        confirm: "Transmettre",
      }
    : {
        header: `Retirer ${username} de l’équipe ?`,
        message: `${username} perdra sa place dans les duels qui n’ont pas commencé. Un duel en cours garde sa participation.`,
        confirm: "Retirer",
      };
}

/**
 * Membres que je peux voir, capitaine en tête, avec un lien vers leur profil. Le capitaine
 * gère chaque membre depuis un menu : transmettre son rôle, ou retirer le membre.
 */
export default function TeamMembers({
  team,
  onRosterChanged,
  onTeamChanged,
}: TeamMembersProps) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const isCaptain = team.myRole === "captain";
  const members = useMemo(() => captainFirst(team.members), [team.members]);
  const [menuFor, setMenuFor] = useState<TeamMemberDto | null>(null);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const run = async ({ action, member }: PendingConfirmation) => {
    if (pending) return;

    const { id, username } = member.player;
    setPending(true);
    setMessage(null);
    try {
      if (action === "transfer") await apiClient.transferTeamCaptaincy(id);
      else await apiClient.removeTeamMember(id);
      setMessage({
        text:
          action === "transfer"
            ? `${username} est maintenant capitaine.`
            : `${username} ne fait plus partie de l’équipe.`,
        error: false,
      });
      onRosterChanged();
      // Le menu du membre disparaît avec la nouvelle composition : le focus passe à la section.
      sectionRef.current?.focus();
    } catch (error) {
      const text = teamErrorMessage(
        error,
        action === "transfer"
          ? `Impossible de transmettre le rôle à ${username}. Réessaie.`
          : `Impossible de retirer ${username}. Réessaie.`,
      );
      const code = teamErrorCode(error);
      if (code === "NO_TEAM" || code === "NOT_CAPTAIN") {
        onTeamChanged(text);
        return;
      }
      // Membre parti, bloqué ou sanctionné entre-temps : la liste est relue.
      if (error instanceof ApiError && error.status === 404) onRosterChanged();
      setMessage({ text, error: true });
    } finally {
      setPending(false);
    }
  };

  const texts = confirmation ? confirmationTexts(confirmation) : null;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-team-section"
      aria-labelledby={titleId}
    >
      <FriendsSectionHeading
        id={titleId}
        icon={peopleOutline}
        title="Membres"
        subtitle={`${formatMemberCount(members.length)} · ${team.maxMembers} au plus`}
      />

      <ul className="sq-team-list" role="list" aria-label="Membres de l’équipe">
        {members.map((member) => (
          <li
            key={member.player.id}
            className={`sq-team-row${member.isMe ? " is-me" : ""}`}
          >
            <TeamPlayerIdentity
              player={member.player}
              isMe={member.isMe}
              meta={`${teamRoleLabel(member.role)} · ${formatTeamLevel(member.player.level)}`}
              linked
            />
            {isCaptain && !member.isMe && (
              <button
                type="button"
                className="sq-team-icon-button"
                aria-label={`Gérer ${member.player.username}`}
                aria-disabled={pending}
                onClick={() => {
                  if (!pending) setMenuFor(member);
                }}
              >
                <IonIcon icon={ellipsisVertical} aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>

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

      <IonActionSheet
        isOpen={menuFor !== null}
        header={menuFor?.player.username}
        onDidDismiss={() => setMenuFor(null)}
        buttons={[
          {
            text: "Transmettre le rôle de capitaine",
            handler: () => {
              if (menuFor)
                setConfirmation({ action: "transfer", member: menuFor });
            },
          },
          {
            text: "Retirer de l’équipe",
            role: "destructive",
            handler: () => {
              if (menuFor)
                setConfirmation({ action: "remove", member: menuFor });
            },
          },
          { text: "Annuler", role: "cancel" },
        ]}
      />

      <IonAlert
        isOpen={confirmation !== null}
        header={texts?.header}
        message={texts?.message}
        buttons={[
          { text: "Annuler", role: "cancel" },
          { text: texts?.confirm ?? "Confirmer", role: "confirm" },
        ]}
        onDidDismiss={(event) => {
          const confirmed = confirmation;
          setConfirmation(null);
          // L'action part après la fermeture : Ionic a rendu le focus au menu du membre,
          // que la nouvelle composition remplace ensuite par la section.
          if (confirmed && event.detail.role === "confirm") void run(confirmed);
        }}
      />
    </section>
  );
}
