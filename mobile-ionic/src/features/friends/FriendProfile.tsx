import {
  IonButtons,
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
  useIonRouter,
} from "@ionic/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation, useMatch, useParams } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import ErrorBoundary from "../../components/ErrorBoundary";
import PageBackButton from "../../components/PageBackButton";
import PlayerAvatar from "../../components/PlayerAvatar";
import PlayerSafetyMenu from "./PlayerSafetyMenu";
import {
  ApiError,
  apiClient,
  type FriendProfileDto,
} from "../../services/apiClient";
import { cheminRetourInfosGroupe } from "../../services/messageNavigation";
import { TEAMS_TAB_PATH, teamSectionFromSearch } from "../../services/teamsDto";
import "./FriendProfile.css";

const FriendConversation = lazy(() => import("./FriendConversation"));
const FriendProfileDetails = lazy(() => import("./FriendProfileDetails"));

export default function FriendProfile({
  conversation = false,
}: {
  conversation?: boolean;
}) {
  const { playerId = "" } = useParams();
  const match = useMatch(
    conversation ? "/amis/:playerId/messages" : "/amis/:playerId",
  );
  const { player } = useAuth();
  const profilePath = `/amis/${encodeURIComponent(playerId)}`;
  const active = Boolean(match && match.params.playerId === playerId);
  return (
    <FriendProfilePage
      key={`${player?.id}:${playerId}`}
      playerId={playerId}
      myId={player?.id ?? ""}
      profilePath={profilePath}
      active={active}
      conversation={conversation}
    />
  );
}

function FriendProfilePage({
  playerId,
  myId,
  profilePath,
  active,
  conversation,
}: {
  playerId: string;
  myId: string;
  profilePath: string;
  active: boolean;
  conversation: boolean;
}) {
  const router = useIonRouter();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const origine = params.get("retour");
  const retourAccueil = params.get("boite") === "accueil";
  const contexteBoite = retourAccueil ? "?boite=accueil" : "";
  const discussionDepuisProfil = origine === "profil";
  const profilDepuisDiscussion =
    origine === "discussion" || origine === "discussion-profil";
  // Profil d'un coéquipier ouvert depuis l'onglet Équipes (membres, classement, sélection).
  const profilDepuisEquipe = !conversation && origine === "equipe";
  const sectionEquipe = teamSectionFromSearch(search);
  const retourEquipe =
    sectionEquipe === "classement"
      ? TEAMS_TAB_PATH
      : `${TEAMS_TAB_PATH}&section=${sectionEquipe}`;
  // Profil d'un membre ouvert depuis les infos d'un groupe (identifiant de groupe vérifié).
  const infosDuGroupe = conversation ? null : cheminRetourInfosGroupe(search);
  const listeDuJoueur =
    infosDuGroupe ?? (profilDepuisEquipe ? retourEquipe : "/amis");
  const cheminDiscussion = `${profilePath}/messages`;
  const cheminPourDiscuter =
    origine === "discussion"
      ? `${cheminDiscussion}${contexteBoite}`
      : `${cheminDiscussion}?retour=profil`;
  const cheminProfilDepuisDiscussion = `${profilePath}?retour=${discussionDepuisProfil ? "discussion-profil" : "discussion"}${retourAccueil ? "&boite=accueil" : ""}`;

  let retour = {
    to: "/amis",
    accessibleLabel: "Retour aux amis",
  };
  if (conversation) {
    retour = discussionDepuisProfil
      ? {
          to: profilePath,
          accessibleLabel: "Retour au profil",
        }
      : {
          to: `/messages${contexteBoite}`,
          accessibleLabel: "Retour aux messages",
        };
  } else if (profilDepuisDiscussion) {
    retour = {
      to: cheminPourDiscuter,
      accessibleLabel: "Retour à la conversation",
    };
  } else if (profilDepuisEquipe) {
    retour = {
      to: retourEquipe,
      accessibleLabel: "Retour aux équipes",
    };
  } else if (infosDuGroupe) {
    retour = {
      to: infosDuGroupe,
      accessibleLabel: "Retour aux infos du groupe",
    };
  }

  const [profile, setProfile] = useState<FriendProfileDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void apiClient.getFriendProfile(playerId, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setProfile(data);
          setError(null);
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof ApiError && cause.status === 404
              ? "Joueur introuvable."
              : "Impossible de charger le profil.",
          );
        }
      },
    );
    return () => controller.abort();
  }, [active, playerId, retry]);

  async function changeFollow(): Promise<void> {
    if (!profile || pending) return;
    const previous = profile;
    const following = !profile.following;
    setPending(true);
    setError(null);
    // Bascule immédiate : le bouton et le compteur répondent avant la requête.
    setProfile({
      ...profile,
      following,
      // Compte privé hors amis : pas de compteur à ajuster.
      followerCount:
        profile.followerCount === undefined
          ? undefined
          : Math.max(0, profile.followerCount + (following ? 1 : -1)),
      activitySummary: following ? profile.activitySummary : null,
    });
    try {
      if (following) await apiClient.followPlayer(playerId);
      else await apiClient.unfollowPlayer(playerId);
      setRetry((value) => value + 1);
    } catch {
      setProfile(previous);
      setError("Impossible de modifier le suivi. Réessaie.");
    } finally {
      setPending(false);
    }
  }

  function refresh(): void {
    setError(null);
    setRetry((value) => value + 1);
  }

  return (
    <IonPage>
      <IonHeader className={conversation ? "messages-header" : undefined}>
        {/* Nom du joueur centré entre le retour et le menu, comme dans `TopBar`. */}
        <IonToolbar className="top-bar-navigation">
          <IonButtons slot="start">
            <PageBackButton {...retour} />
          </IonButtons>
          <IonTitle>
            {conversation && profile ? (
              <Link
                className="friend-chat-recipient"
                to={cheminProfilDepuisDiscussion}
                aria-label={`Voir le profil de ${profile.player.username}`}
              >
                <PlayerAvatar
                  username={profile.player.username}
                  avatarUrl={profile.player.avatarUrl}
                  frame={profile.player.equippedFrame}
                  className="friend-chat-header-avatar"
                />
                <span>{profile.player.username}</span>
              </Link>
            ) : conversation ? (
              "Conversation"
            ) : (
              "Profil du joueur"
            )}
          </IonTitle>
          {profile && !conversation && (
            <IonButtons slot="end">
              {/* Signaler ou bloquer ce joueur : son profil se ferme sur la liste d'origine. */}
              <PlayerSafetyMenu
                playerId={profile.player.id}
                username={profile.player.username}
                onBlocked={() => router.push(listeDuJoueur, "back", "replace")}
              />
            </IonButtons>
          )}
        </IonToolbar>
      </IonHeader>
      <IonContent className="friend-detail-content" scrollY={!conversation}>
        <ErrorBoundary fallbackTitle="Impossible d’afficher cet écran">
          {error && (
            <div className="friend-detail-status">
              <p role="alert">{error}</p>
              <button
                type="button"
                className="sq-button-primary"
                onClick={refresh}
              >
                Réessayer
              </button>
            </div>
          )}
          {!profile && !error && (
            <FriendProfileSkeleton conversation={conversation} />
          )}
          {profile && !conversation && (
            <Suspense fallback={<FriendProfileSkeleton />}>
              <FriendProfileDetails
                profile={profile}
                conversationPath={cheminPourDiscuter}
                onResumeConversation={
                  profilDepuisDiscussion
                    ? () => router.push(cheminPourDiscuter, "back", "replace")
                    : undefined
                }
                pending={pending}
                onFollow={() => void changeFollow()}
              />
            </Suspense>
          )}
          {profile && conversation && active && !error && (
            <Suspense
              fallback={
                <div className="friend-detail-status">
                  <p role="status">Chargement de la conversation…</p>
                  <div
                    className="sq-skeleton sq-skeleton-heading"
                    aria-hidden="true"
                  />
                </div>
              }
            >
              <FriendConversation peer={profile.player} myId={myId} />
            </Suspense>
          )}
        </ErrorBoundary>
      </IonContent>
    </IonPage>
  );
}

/**
 * Silhouette du profil pendant le chargement : même gabarit que la carte
 * d'identité, pour que l'arrivée des données ne fasse pas sauter la page.
 */
function FriendProfileSkeleton({
  conversation = false,
}: {
  conversation?: boolean;
}) {
  if (conversation) {
    return (
      <div className="friend-detail-status">
        <p role="status">Chargement de la conversation…</p>
        <div className="sq-skeleton sq-skeleton-heading" aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className="friend-detail-skeleton" aria-busy="true">
      <p role="status" className="sq-visually-hidden">
        Chargement du profil…
      </p>
      <div className="sq-card friend-detail-skeleton-card" aria-hidden="true">
        <div className="friend-detail-skeleton-identity">
          <div className="sq-skeleton friend-detail-skeleton-avatar" />
          <div className="friend-detail-skeleton-lines">
            <div className="sq-skeleton friend-detail-skeleton-line is-badge" />
            <div className="sq-skeleton friend-detail-skeleton-line is-title" />
            <div className="sq-skeleton friend-detail-skeleton-line" />
          </div>
        </div>
        <div className="sq-skeleton friend-detail-skeleton-button" />
        <div className="sq-skeleton friend-detail-skeleton-bar" />
      </div>
      <div
        className="sq-card sq-skeleton friend-detail-skeleton-panel"
        aria-hidden="true"
      />
    </div>
  );
}
