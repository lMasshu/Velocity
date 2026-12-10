import { IonAlert, IonIcon } from "@ionic/react";
import {
  exitOutline,
  peopleOutline,
  podiumOutline,
  ribbonOutline,
} from "ionicons/icons";
import { useCallback, useId, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { duelOutline } from "../../components/customIcons";
import { apiClient } from "../../services/apiClient";
import { teamErrorCode, teamErrorMessage } from "./teamErrors";
import {
  teamSectionFromSearch,
  type MyTeamDto,
  type TeamSection,
} from "../../services/teamsDto";
import ProfileTabs, { type ProfileTab } from "../../components/ProfileTabs";
import { panelId, tabId } from "../../components/profileTabIds";
import {
  formatMemberCount,
  formatTeamPoints,
  formatTeamRank,
} from "./teamFormat";
import TeamAvatar from "./TeamAvatar";
import TeamDuels from "./TeamDuels";
import TeamInvitePlayers from "./TeamInvitePlayers";
import TeamLeaderboard from "./TeamLeaderboard";
import TeamMembers from "./TeamMembers";
import TeamProfileEditor from "./TeamProfileEditor";
import TeamProfileLink from "./TeamProfileLink";
import TeamRanking from "./TeamRanking";
import TeamSportSchedule from "./TeamSportSchedule";

export interface MyTeamViewProps {
  team: MyTeamDto;
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est chargé. */
  active: boolean;
  /** Champs modifiés par une action, sans écraser un changement concurrent. */
  onTeamUpdated: (changes: Partial<MyTeamDto>) => void;
  /** L'équipe a changé (composition, rôle, départ ailleurs) : l'onglet la relit. */
  onTeamChanged: (notice?: string) => void;
  /** J'ai quitté l'équipe. */
  onLeft: () => void;
}

const DUELS_NOTE =
  "Ta sélection dans les duels qui n’ont pas commencé sera retirée ; un duel en cours garde ta participation.";

const TEAM_SECTIONS: ProfileTab<TeamSection>[] = [
  { id: "classement", label: "Classement", icon: podiumOutline },
  { id: "duels", label: "Duels", icon: duelOutline },
  { id: "membres", label: "Membres", icon: peopleOutline },
];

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
  const tabsId = `${titleId}-equipe`;
  const navigate = useNavigate();
  const location = useLocation();
  const section = teamSectionFromSearch(location.search);

  const selectSection = (next: TeamSection) => {
    if (next === section) return;
    const params = new URLSearchParams(location.search);
    if (next === "classement") params.delete("section");
    else params.set("section", next);
    navigate(
      { search: params.toString(), hash: location.hash },
      {
        replace: true,
        state: location.state,
      },
    );
  };
  const sectionPanel = (id: TeamSection) => ({
    id: panelId(tabsId, id),
    role: "tabpanel",
    "aria-labelledby": tabId(tabsId, id),
    tabIndex: 0,
    hidden: section !== id,
    className: "sq-team-section-panel",
  });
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
      <section
        className="sq-team-card sq-team-overview"
        aria-labelledby={titleId}
      >
        <div className="sq-team-overview-identity">
          <TeamAvatar
            teamId={team.id}
            username={team.name}
            avatarUrl={team.avatarUrl}
            className="sq-team-overview-avatar"
          />
          <div className="sq-team-overview-name">
            <h2
              id={titleId}
              className="sq-team-title"
              aria-label={`Mon équipe ${team.name}`}
            >
              <span className="sq-team-overline">Mon équipe</span>{" "}
              <TeamProfileLink
                teamId={team.id}
                label={`Voir le profil de l’équipe ${team.name}`}
              >
                {team.name}
              </TeamProfileLink>
            </h2>
            <ul className="sq-team-facts" role="list">
              <li className="sq-team-fact">
                {isCaptain && (
                  <IonIcon icon={ribbonOutline} aria-hidden="true" />
                )}
                {isCaptain ? "Tu es capitaine" : "Tu es membre"}
              </li>
              <li className="sq-team-fact">
                {formatMemberCount(team.members.length)}
              </li>
              <li className="sq-team-fact">
                {formatTeamPoints(team.points)}
                {team.rank !== null && ` · ${formatTeamRank(team.rank)}`}
              </li>
            </ul>
          </div>
        </div>
        <TeamSportSchedule
          schedule={team.sport}
          isCaptain={isCaptain}
          onScheduled={(sport) => onTeamUpdated({ sport })}
          onTeamChanged={onTeamChanged}
        />
        {isCaptain && (
          <TeamProfileEditor
            team={team}
            active={active}
            onTeamUpdated={({
              name,
              avatarUrl,
              nameEditableAt,
              avatarEditableAt,
            }) =>
              onTeamUpdated({
                name,
                avatarUrl,
                nameEditableAt,
                avatarEditableAt,
              })
            }
            onTeamChanged={onTeamChanged}
          />
        )}
      </section>

      <div className="sq-team-section-tabs">
        <ProfileTabs
          tabs={TEAM_SECTIONS}
          activeTab={section}
          onChange={selectSection}
          idPrefix={tabsId}
          label="Sections de mon équipe"
          showAllLabels
        />
      </div>
      <div {...sectionPanel("classement")}>
        <TeamLeaderboard
          active={active && section === "classement"}
          refreshKey={rosterVersion}
          onTeamChanged={onTeamChanged}
        />
        <TeamRanking
          active={active && section === "classement"}
          myTeamId={team.id}
        />
      </div>
      <div {...sectionPanel("duels")}>
        <TeamDuels
          team={team}
          myRole={team.myRole}
          active={active && section === "duels"}
          onTeamChanged={onTeamChanged}
        />
      </div>
      <div {...sectionPanel("membres")}>
        <TeamMembers
          team={team}
          onRosterChanged={rosterChanged}
          onTeamChanged={onTeamChanged}
        />
        {isCaptain && (
          <TeamInvitePlayers
            team={team}
            active={active && section === "membres"}
            onTeamChanged={onTeamChanged}
          />
        )}

        <div className="sq-team-leave">
          <button
            type="button"
            className="sq-button-secondary sq-team-button is-danger"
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
      </div>
    </>
  );
}
