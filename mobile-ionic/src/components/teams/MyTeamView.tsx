import { IonAlert, IonIcon } from "@ionic/react";
import { exitOutline, ribbonOutline } from "ionicons/icons";
import { useCallback, useId, useState } from "react";
import { apiClient } from "../../services/apiClient";
import { teamErrorCode, teamErrorMessage } from "../../services/teamErrors";
import type { MyTeamDto } from "../../services/teamsDto";
import { formatMemberCount } from "./teamFormat";
import TeamDuels from "./TeamDuels";
import TeamInvitePlayers from "./TeamInvitePlayers";
import TeamLeaderboard from "./TeamLeaderboard";
import TeamMembers from "./TeamMembers";
import TeamSportSchedule from "./TeamSportSchedule";

export interface MyTeamViewProps {
  team: MyTeamDto;
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est chargé. */
  active: boolean;
  /** Nouvelle version de l'équipe renvoyée par une action (sport programmé). */
  onTeamUpdated: (team: MyTeamDto) => void;
  /** L'équipe a changé (composition, rôle, départ ailleurs) : l'onglet la relit. */
  onTeamChanged: (notice?: string) => void;
  /** J'ai quitté l'équipe. */
  onLeft: () => void;
}

const DUELS_NOTE =
  "Ta sélection dans les duels qui n’ont pas commencé sera retirée ; un duel en cours garde ta participation.";

/**
 * Conséquences annoncées avant de quitter l'équipe : succession du capitaine au membre le
 * plus ancien, ou fermeture de l'équipe quand son dernier membre part. Un simple membre n'est
 * jamais le dernier (le capitaine reste). Un membre bloqué ou sanctionné n'est pas listé :
 * un capitaine qui ne voit personne d'autre n'est pas forcément le dernier.
 */
function leaveConsequences(team: MyTeamDto): string {
  if (team.myRole !== "captain") {
    return `${DUELS_NOTE} Pour revenir, il te faudra une nouvelle invitation.`;
  }

  const othersShown = team.members.some((member) => !member.isMe);
  return othersShown
    ? `Ton rôle de capitaine passera au membre le plus ancien, sauf si tu le transmets avant de partir. ${DUELS_NOTE}`
    : "Si tu es le dernier membre, l’équipe sera fermée : ses invitations et ses duels en attente seront annulés. Sinon, ton rôle de capitaine passera au membre le plus ancien.";
}

/**
 * Écran Mon équipe : nom, rôle et sport de la semaine, classement hebdomadaire, duels,
 * membres, invitations (capitaine) et départ.
 */
export default function MyTeamView({
  team,
  active,
  onTeamUpdated,
  onTeamChanged,
  onLeft,
}: MyTeamViewProps) {
  const titleId = useId();
  const isCaptain = team.myRole === "captain";
  const [rosterVersion, setRosterVersion] = useState(0);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const rosterChanged = useCallback(() => {
    setRosterVersion((version) => version + 1);
    onTeamChanged();
  }, [onTeamChanged]);

  const leave = async () => {
    if (leaving) return;

    setLeaving(true);
    setLeaveError(null);
    try {
      await apiClient.leaveTeam();
      onLeft();
    } catch (error) {
      const text = teamErrorMessage(
        error,
        "Impossible de quitter l’équipe. Réessaie.",
      );
      if (teamErrorCode(error) === "NO_TEAM") {
        onTeamChanged(text);
        return;
      }
      setLeaveError(text);
    } finally {
      setLeaving(false);
    }
  };

  return (
    <>
      <section className="sq-team-card" aria-labelledby={titleId}>
        <h2 id={titleId} className="sq-team-title">
          <span className="sq-team-overline">Mon équipe</span> {team.name}
        </h2>
        <ul className="sq-team-facts" role="list">
          <li className="sq-team-fact">
            {isCaptain && <IonIcon icon={ribbonOutline} aria-hidden="true" />}
            {isCaptain ? "Tu es capitaine" : "Tu es membre"}
          </li>
          <li className="sq-team-fact">
            {formatMemberCount(team.members.length)}
          </li>
        </ul>
        <TeamSportSchedule
          schedule={team.sport}
          isCaptain={isCaptain}
          onScheduled={(sport) => onTeamUpdated({ ...team, sport })}
          onTeamChanged={onTeamChanged}
        />
      </section>

      <TeamLeaderboard
        active={active}
        refreshKey={rosterVersion}
        onTeamChanged={onTeamChanged}
      />

      <TeamDuels
        team={team}
        myRole={team.myRole}
        active={active}
        onTeamChanged={onTeamChanged}
      />

      <TeamMembers
        team={team}
        onRosterChanged={rosterChanged}
        onTeamChanged={onTeamChanged}
      />

      {isCaptain && (
        <TeamInvitePlayers
          team={team}
          active={active}
          onTeamChanged={onTeamChanged}
        />
      )}

      <div className="sq-team-leave">
        <button
          type="button"
          className="sq-team-button is-danger"
          aria-disabled={leaving}
          onClick={() => {
            if (!leaving) setConfirmLeave(true);
          }}
        >
          <IonIcon icon={exitOutline} aria-hidden="true" />
          {leaving ? "Départ…" : "Quitter l’équipe"}
        </button>
        {leaveError && (
          <p className="sq-team-error" role="alert">
            {leaveError}
          </p>
        )}
      </div>

      <IonAlert
        isOpen={confirmLeave}
        header={`Quitter l’équipe ${team.name} ?`}
        message={leaveConsequences(team)}
        buttons={[
          { text: "Annuler", role: "cancel" },
          { text: "Quitter", role: "confirm" },
        ]}
        onDidDismiss={(event) => {
          setConfirmLeave(false);
          if (event.detail.role === "confirm") void leave();
        }}
      />
    </>
  );
}
