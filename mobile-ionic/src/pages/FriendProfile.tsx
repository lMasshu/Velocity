import {
  IonButton,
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
import { useAuth } from "../auth/authContext";
import ErrorBoundary from "../components/ErrorBoundary";
import FriendsBackButton from "../components/FriendsBackButton";
import PlayerAvatar from "../components/PlayerAvatar";
import PlayerSafetyMenu from "../components/PlayerSafetyMenu";
import {
  ApiError,
  apiClient,
  type FriendProfileDto,
} from "../services/apiClient";
import "./FriendProfile.css";

const FriendConversation = lazy(
  () => import("../components/FriendConversation"),
);
const FriendProfileDetails = lazy(
  () => import("../components/FriendProfileDetails"),
);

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
  const cheminDiscussion = `${profilePath}/messages`;
  const cheminPourDiscuter =
    origine === "discussion"
      ? `${cheminDiscussion}${contexteBoite}`
      : `${cheminDiscussion}?retour=profil`;
  const cheminProfilDepuisDiscussion = `${profilePath}?retour=${discussionDepuisProfil ? "discussion-profil" : "discussion"}${retourAccueil ? "&boite=accueil" : ""}`;

  let retour = {
    to: "/amis",
    label: "Amis",
    accessibleLabel: "Retour aux amis",
  };
  if (conversation) {
    retour = discussionDepuisProfil
      ? {
          to: profilePath,
          label: "Profil",
          accessibleLabel: "Retour au profil",
        }
      : {
          to: `/messages${contexteBoite}`,
          label: "Messages",
          accessibleLabel: "Retour aux messages",
        };
  } else if (profilDepuisDiscussion) {
    retour = {
      to: cheminPourDiscuter,
      label: "Discussion",
      accessibleLabel: "Retour à la conversation",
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
    const following = !profile.following;
    setPending(true);
    setError(null);
    try {
      if (following) await apiClient.followPlayer(playerId);
      else await apiClient.unfollowPlayer(playerId);
      setProfile(
        (current) =>
          current && {
            ...current,
            following,
            // Compte privé hors amis : pas de compteur à ajuster.
            followerCount:
              current.followerCount === undefined
                ? undefined
                : Math.max(0, current.followerCount + (following ? 1 : -1)),
            activitySummary: following ? current.activitySummary : null,
          },
      );
      setRetry((value) => value + 1);
    } catch {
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
        <IonToolbar>
          <IonButtons slot="start">
            <FriendsBackButton {...retour} />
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
              {/* Signaler ou bloquer ce joueur. */}
              <PlayerSafetyMenu
                playerId={profile.player.id}
                username={profile.player.username}
                onBlocked={() => router.push("/amis", "back", "replace")}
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
              <IonButton fill="outline" onClick={refresh}>
                Réessayer
              </IonButton>
            </div>
          )}
          {!profile && !error && (
            <div className="friend-detail-status">
              <p role="status">Chargement du profil…</p>
              <div
                className="sq-skeleton sq-skeleton-heading"
                aria-hidden="true"
              />
            </div>
          )}
          {profile && !conversation && (
            <Suspense
              fallback={
                <p className="friend-detail-status" role="status">
                  Chargement du profil…
                </p>
              }
            >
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
