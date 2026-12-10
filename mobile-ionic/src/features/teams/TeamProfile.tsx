import { IonContent, IonPage } from "@ionic/react";
import { useEffect, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import FriendsBackButton from "../../components/FriendsBackButton";
import TopBar from "../../components/TopBar";
import TeamAvatar from "./TeamAvatar";
import { apiClient, ApiError } from "../../services/apiClient";
import { TEAMS_TAB_PATH, type TeamProfileDto } from "../../services/teamsDto";
import {
  formatMemberCount,
  formatTeamPoints,
  formatTeamRank,
  teamSportLabel,
} from "./teamFormat";
import "./TeamProfile.css";

const creationDate = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
});

type TeamProfileState =
  | { status: "loading" }
  | { status: "ready"; team: TeamProfileDto }
  | { status: "not-found" }
  | { status: "failed" };

function returnDestination(state: unknown): string {
  if (
    typeof state === "object" &&
    state !== null &&
    "returnTo" in state &&
    typeof state.returnTo === "string" &&
    state.returnTo.startsWith("/") &&
    !state.returnTo.startsWith("//")
  ) {
    return state.returnTo;
  }
  return TEAMS_TAB_PATH;
}

/** Fiche d'identité d'une équipe : aucune information personnelle de ses membres. */
export default function TeamProfile() {
  const { teamId } = useParams<{ teamId: string }>();
  const location = useLocation();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<TeamProfileState>({ status: "loading" });
  const backTo = returnDestination(location.state);

  useEffect(() => {
    if (!teamId) {
      setState({ status: "not-found" });
      return;
    }

    const controller = new AbortController();
    let current = true;
    setState({ status: "loading" });
    void apiClient.getTeamProfile(teamId, controller.signal).then(
      (team) => {
        if (current) setState({ status: "ready", team });
      },
      (error: unknown) => {
        if (!current || controller.signal.aborted) return;
        if (
          error instanceof ApiError &&
          (error.status === 400 || error.status === 404)
        ) {
          setState({ status: "not-found" });
        } else {
          setState({ status: "failed" });
        }
      },
    );
    return () => {
      current = false;
      controller.abort();
    };
  }, [teamId, location.key, attempt]);

  return (
    <IonPage>
      <TopBar title="Équipe" />
      <IonContent fullscreen>
        <main className="sq-team-profile-page">
          <FriendsBackButton
            to={backTo}
            label="Équipes"
            accessibleLabel="Retour aux équipes"
          />
          {state.status === "loading" && (
            <p className="sq-team-profile-status" role="status">
              Chargement du profil de l’équipe…
            </p>
          )}
          {state.status === "failed" && (
            <div className="sq-team-profile-error" role="alert">
              <p>Impossible de charger le profil de l’équipe.</p>
              <button
                type="button"
                className="sq-team-button"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Réessayer
              </button>
            </div>
          )}
          {state.status === "not-found" && (
            <p className="sq-team-profile-error" role="alert">
              Équipe introuvable.
            </p>
          )}
          {state.status === "ready" && (
            <article
              className="sq-card sq-team-profile-card"
              aria-labelledby="team-profile-name"
            >
              <TeamAvatar
                teamId={state.team.id}
                username={state.team.name}
                avatarUrl={state.team.avatarUrl}
                className="sq-team-profile-avatar"
              />
              <h1 id="team-profile-name">{state.team.name}</h1>
              <p>{formatMemberCount(state.team.memberCount)}</p>
              <p>{teamSportLabel(state.team.sport)} cette semaine</p>
              <p>
                {formatTeamPoints(state.team.points)}
                {state.team.rank !== null &&
                  ` · ${formatTeamRank(state.team.rank)} du classement`}
              </p>
              {state.team.hasOpenDuel && <p>Duel en cours</p>}
              <p>
                Équipe créée le{" "}
                <time dateTime={state.team.createdAt}>
                  {creationDate.format(new Date(state.team.createdAt))}
                </time>
              </p>
            </article>
          )}
        </main>
      </IonContent>
    </IonPage>
  );
}
