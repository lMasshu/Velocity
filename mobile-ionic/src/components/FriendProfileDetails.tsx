import { IonButton } from "@ionic/react";
import { useId } from "react";
import type { FriendProfileDto } from "../services/apiClient";
import { formatDuration } from "../services/friendActivityFormat";
import { formatMetricNumber } from "../services/formatMetricNumber";
import { levelProgress, XP_PER_LEVEL } from "../services/playerLevel";
import { practicedSportLabel } from "../services/practicedSports";
import PlayerAvatar from "./PlayerAvatar";
import "./FriendProfileDetails.css";

const membershipDate = new Intl.DateTimeFormat("fr-FR", {
  month: "long",
  year: "numeric",
});

export default function FriendProfileDetails({
  profile,
  conversationPath,
  pending,
  onFollow,
  onResumeConversation,
}: {
  profile: FriendProfileDto;
  conversationPath: string;
  pending: boolean;
  onFollow: () => void;
  onResumeConversation?: () => void;
}) {
  const progressTitle = useId();
  const activityTitle = useId();
  const {
    player,
    following,
    followsMe,
    followerCount = 0,
    followingCount = 0,
    activitySummary = null,
    restricted = false,
  } = profile;
  const progress = levelProgress(player.experience);
  const mutual = following && followsMe;

  return (
    <main className="friend-detail-profile">
      <section className="sq-card friend-profile-hero">
        <header className="friend-profile-identity">
          <PlayerAvatar
            username={player.username}
            avatarUrl={player.avatarUrl}
            className="friend-detail-avatar"
          />
          <div>
            <h1>{player.username}</h1>
            <p>
              Membre depuis {membershipDate.format(new Date(player.createdAt))}
            </p>
            {practicedSportLabel(player.practicedSport) && (
              <p className="friend-profile-sport">
                Sport pratiqué : {practicedSportLabel(player.practicedSport)}
              </p>
            )}
            {player.accountVisibility === "private" && (
              <p className="friend-profile-private">Compte privé</p>
            )}
          </div>
        </header>
        {/* Compte privé hors amis : ni abonnés ni abonnements. */}
        {!restricted && (
          <dl className="friend-profile-metrics friend-profile-network">
            <div>
              <dt>Abonnés</dt>
              <dd>{formatMetricNumber(followerCount)}</dd>
            </div>
            <div>
              <dt>Abonnements</dt>
              <dd>{formatMetricNumber(followingCount)}</dd>
            </div>
          </dl>
        )}
        <div className="friend-detail-actions">
          <IonButton
            fill={following ? "outline" : "solid"}
            disabled={pending}
            onClick={onFollow}
          >
            {following ? "Ne plus suivre" : "Suivre"}
          </IonButton>
          {mutual && (
            <IonButton
              routerLink={onResumeConversation ? undefined : conversationPath}
              routerDirection="forward"
              onClick={onResumeConversation}
            >
              {onResumeConversation ? "Reprendre la discussion" : "Discuter"}
            </IonButton>
          )}
        </div>
        {!mutual && (
          <p className="friend-profile-hint">
            Suivez-vous mutuellement pour pouvoir discuter.
          </p>
        )}
        <FeaturedAchievements trophies={profile.featuredAchievements} />
      </section>

      <section
        className="sq-card friend-profile-panel"
        aria-labelledby={progressTitle}
      >
        <h2 id={progressTitle}>Niveau {player.level}</h2>
        <p>{formatMetricNumber(player.experience)} XP au total</p>
        <progress
          value={progress.xpInLevel}
          max={XP_PER_LEVEL}
          aria-label={`Progression vers le niveau ${progress.level + 1}`}
        />
        <p>
          {formatMetricNumber(progress.xpToNextLevel)} XP avant le niveau{" "}
          {progress.level + 1}
        </p>
      </section>

      {restricted ? (
        <section className="sq-card friend-profile-panel">
          <h2>Compte privé</h2>
          <p className="friend-profile-hint">
            Seuls ses amis voient ses statistiques, ses abonnés et ses
            abonnements. Suivez-vous mutuellement pour devenir amis.
          </p>
        </section>
      ) : (
        <section
          className="sq-card friend-profile-panel"
          aria-labelledby={activityTitle}
        >
          <h2 id={activityTitle}>Activité récente</h2>
          <p>30 derniers jours</p>
          {activitySummary ? (
            activitySummary.activityCount > 0 ? (
              <dl className="friend-profile-metrics">
                <div>
                  <dt>Sorties</dt>
                  <dd>{formatMetricNumber(activitySummary.activityCount)}</dd>
                </div>
                <div>
                  <dt>Distance</dt>
                  <dd>
                    {formatMetricNumber(activitySummary.distanceMeters / 1000, {
                      maximumFractionDigits: 1,
                    })}{" "}
                    km
                  </dd>
                </div>
                <div>
                  <dt>Temps actif</dt>
                  <dd>{formatDuration(activitySummary.durationSeconds)}</dd>
                </div>
              </dl>
            ) : (
              <p className="friend-profile-hint">
                Aucune sortie enregistrée sur cette période.
              </p>
            )
          ) : following ? (
            <p role="status">Chargement de l’activité…</p>
          ) : (
            <p className="friend-profile-hint">
              Suis ce joueur pour voir le bilan de ses sorties.
            </p>
          )}
        </section>
      )}
    </main>
  );
}
import FeaturedAchievements from "./FeaturedAchievements";
