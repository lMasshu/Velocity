import { IonIcon } from "@ionic/react";
import {
  calendarOutline,
  chatbubblesOutline,
  flagOutline,
  lockClosedOutline,
  medalOutline,
  navigateOutline,
  peopleOutline,
  personAddOutline,
  personRemoveOutline,
  timeOutline,
} from "ionicons/icons";
import { useId } from "react";
import { Link } from "react-router-dom";
import type {
  FriendActivitySummaryDto,
  FriendProfileDto,
} from "../../services/apiClient";
import { formatDuration } from "../../services/friendActivityFormat";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import {
  levelPointsText,
  levelProgress,
  nextLevelText,
  XP_PER_LEVEL,
} from "../../services/playerLevel";
import { avatarFrame } from "../../services/avatarFrames";
import { practicedSportDisplay } from "../../services/practicedSports";
import { formatProgressPoints } from "../../services/progressPoints";
import AbbreviatedText from "../../components/AbbreviatedText";
import FeaturedAchievements from "../../components/FeaturedAchievements";
import FriendTrophies from "./FriendTrophies";
import PlayerAvatar from "../../components/PlayerAvatar";
import ProfileBanner from "../../components/ProfileBanner";
import "../../components/ProfileHero.css";
import "./FriendProfileDetails.css";

const NBSP = "\u00a0";

const membershipDate = new Intl.DateTimeFormat("fr-FR", {
  month: "long",
  year: "numeric",
});

/** Lien entre le joueur connecté et ce profil, avec le vocabulaire des suggestions. */
function relationBadge(
  following: boolean,
  followsMe: boolean,
): { label: string; icon: string } | null {
  if (following && followsMe)
    return { label: "Vous vous suivez", icon: peopleOutline };
  if (followsMe) return { label: "Te suit", icon: personAddOutline };
  return null;
}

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
  const nameId = useId();
  const progressTitle = useId();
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
  const sport = practicedSportDisplay(player.practicedSport);
  // Un cadre équipé remplace l'anneau vert, à la même place.
  const framed = avatarFrame(player.equippedFrame) !== null;
  const relation = relationBadge(following, followsMe);
  const isPrivate = player.accountVisibility === "private";
  // La bannière accompagne le profil complet : jamais sur l'en-tête d'un compte privé.
  const banner = restricted ? undefined : profile.banner;

  const chatLabel = onResumeConversation
    ? "Reprendre la discussion"
    : "Discuter";

  // Même en-tête que « Profil » (Profile.tsx, ProfileHero.css) : avatar, nom,
  // compteurs, actions, infos du compte, puis la jauge et les trophées mis en avant.
  return (
    <main className="friend-detail-profile">
      <section
        className={`sq-card sq-profile-hero friend-profile-hero${banner ? " has-banner" : ""}`}
        aria-labelledby={nameId}
      >
        {banner && <ProfileBanner banner={banner} className="is-hero" />}
        <div className="sq-profile-avatar-row">
          <div className="sq-profile-avatar-container">
            <div
              className={`sq-profile-avatar-ring${framed ? " is-framed" : ""}`}
            >
              <PlayerAvatar
                username={player.username}
                avatarUrl={player.avatarUrl}
                frame={player.equippedFrame}
                className="sq-profile-avatar"
              />
            </div>
            {/* Repère visuel : le niveau est annoncé par le compteur « Niveau ». */}
            <span className="sq-profile-avatar-level-chip" aria-hidden="true">
              Niv.{NBSP}
              {player.level}
            </span>
          </div>

          <div className="sq-profile-identity">
            <h1 id={nameId} className="sq-profile-username">
              {player.username}
            </h1>

            <ul className="sq-profile-counters">
              {/* Compte privé hors amis : ni abonnés ni abonnements. */}
              {!restricted && (
                <>
                  <li className="sq-profile-counter">
                    <strong className="sq-tabular">
                      {formatMetricNumber(followerCount)}
                    </strong>
                    <span>Abonnés</span>
                  </li>
                  <li className="sq-profile-counter">
                    <strong className="sq-tabular">
                      {formatMetricNumber(followingCount)}
                    </strong>
                    <span>Abonnements</span>
                  </li>
                </>
              )}
              <li className="sq-profile-counter">
                <strong className="sq-tabular">{player.level}</strong>
                <span>Niveau</span>
              </li>
            </ul>

            <div className={`sq-profile-actions${mutual ? "" : " is-single"}`}>
              {mutual &&
                (onResumeConversation ? (
                  <button
                    type="button"
                    className="sq-profile-action is-primary"
                    onClick={onResumeConversation}
                  >
                    <IonIcon icon={chatbubblesOutline} aria-hidden="true" />
                    <span>{chatLabel}</span>
                  </button>
                ) : (
                  <Link
                    to={conversationPath}
                    className="sq-profile-action is-primary"
                  >
                    <IonIcon icon={chatbubblesOutline} aria-hidden="true" />
                    <span>{chatLabel}</span>
                  </Link>
                ))}
              <button
                type="button"
                className={`sq-profile-action${following ? "" : " is-primary"}`}
                disabled={pending}
                onClick={onFollow}
              >
                <IonIcon
                  icon={following ? personRemoveOutline : personAddOutline}
                  aria-hidden="true"
                />
                <span>
                  {following
                    ? "Ne plus suivre"
                    : followsMe
                      ? "Suivre en retour"
                      : "Suivre"}
                </span>
              </button>
            </div>
            {!mutual && (
              <p className="sq-profile-hint">
                Il faut vous suivre mutuellement pour discuter.
              </p>
            )}

            {/* Infos du compte, comme une bio : une ligne chacune, groupées. */}
            <div className="sq-profile-meta">
              {!restricted && profile.teamName && (
                <span className="sq-profile-meta-row">
                  <IonIcon icon={peopleOutline} aria-hidden="true" />
                  <span>Équipe : {profile.teamName}</span>
                </span>
              )}
              {sport && (
                <span className="sq-profile-meta-row">
                  <IonIcon icon={medalOutline} aria-hidden="true" />
                  <span>Sport pratiqué : {sport.label}</span>
                </span>
              )}
              <span className="sq-profile-meta-row">
                <IonIcon icon={calendarOutline} aria-hidden="true" />
                <span>
                  Membre depuis{" "}
                  {membershipDate.format(new Date(player.createdAt))}
                </span>
              </span>
              {relation && (
                <span className="sq-profile-meta-row">
                  <IonIcon icon={relation.icon} aria-hidden="true" />
                  <span>{relation.label}</span>
                </span>
              )}
              {isPrivate && (
                <span className="sq-profile-meta-row">
                  <IonIcon icon={lockClosedOutline} aria-hidden="true" />
                  <span>Compte privé</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div
          className="sq-profile-xp-section"
          role="group"
          aria-labelledby={progressTitle}
        >
          <div className="sq-profile-xp-header">
            <h2 id={progressTitle} className="sq-profile-xp-label">
              Points de progression
            </h2>
            <span className="sq-profile-xp-val sq-tabular">
              <AbbreviatedText {...levelPointsText(progress)} />
            </span>
          </div>
          <div className="sq-progress">
            <div
              className="sq-progress-bar sq-progress-green"
              style={{ width: `${progress.percent}%` }}
              role="progressbar"
              aria-label={`Progression vers le niveau ${progress.level + 1}`}
              aria-valuenow={progress.xpInLevel}
              aria-valuemin={0}
              aria-valuemax={XP_PER_LEVEL}
            />
          </div>
          <div className="sq-profile-xp-sub">
            <span>
              <AbbreviatedText
                short={`${formatProgressPoints(player.experience, { form: "short" })} au total`}
                long={`${formatProgressPoints(player.experience)} au total`}
              />
            </span>
            <span>
              <AbbreviatedText {...nextLevelText(progress)} />
            </span>
          </div>
        </div>
        <FeaturedAchievements trophies={profile.featuredAchievements} />
      </section>

      {restricted ? (
        <PrivateProfileCard />
      ) : (
        <>
          <ActivityCard summary={activitySummary} following={following} />
          <FriendTrophies playerId={player.id} visible={following} />
        </>
      )}
    </main>
  );
}

/** Compte privé vu par quelqu'un qui n'est pas son ami. */
function PrivateProfileCard() {
  const titleId = useId();
  return (
    <section
      className="sq-card friend-profile-panel friend-profile-locked"
      aria-labelledby={titleId}
    >
      <span className="friend-profile-locked-icon" aria-hidden="true">
        <IonIcon icon={lockClosedOutline} />
      </span>
      <h2 id={titleId}>Compte privé</h2>
      <p className="friend-profile-hint">
        Seuls ses amis voient ses statistiques, ses trophées, ses abonnés et ses
        abonnements. Vous devenez amis quand vous vous suivez mutuellement.
      </p>
    </section>
  );
}

/** Bilan des 30 derniers jours, réservé aux abonnés du joueur. */
function ActivityCard({
  summary,
  following,
}: {
  summary: FriendActivitySummaryDto | null;
  following: boolean;
}) {
  const titleId = useId();
  return (
    <section className="sq-card friend-profile-panel" aria-labelledby={titleId}>
      <header className="friend-profile-panel-header">
        <h2 id={titleId}>Activité récente</h2>
        <p>30 derniers jours</p>
      </header>
      {summary ? (
        summary.activityCount > 0 ? (
          <dl className="friend-profile-stats">
            <div>
              <dt>
                <IonIcon icon={flagOutline} aria-hidden="true" />
                Sorties
              </dt>
              <dd>{formatMetricNumber(summary.activityCount)}</dd>
            </div>
            <div>
              <dt>
                <IonIcon icon={navigateOutline} aria-hidden="true" />
                Distance
              </dt>
              <dd>
                {formatMetricNumber(summary.distanceMeters / 1000, {
                  maximumFractionDigits: 1,
                })}{" "}
                km
              </dd>
            </div>
            <div>
              <dt>
                <IonIcon icon={timeOutline} aria-hidden="true" />
                Temps actif
              </dt>
              <dd>{formatDuration(summary.durationSeconds)}</dd>
            </div>
          </dl>
        ) : (
          <p className="friend-profile-empty">
            Aucune sortie enregistrée sur cette période.
          </p>
        )
      ) : following ? (
        <>
          <p role="status" className="sq-visually-hidden">
            Chargement de l’activité…
          </p>
          <div className="friend-profile-stats" aria-hidden="true">
            <div className="sq-skeleton friend-profile-stat-skeleton" />
            <div className="sq-skeleton friend-profile-stat-skeleton" />
            <div className="sq-skeleton friend-profile-stat-skeleton" />
          </div>
        </>
      ) : (
        <p className="friend-profile-empty">
          Suis ce joueur pour voir le bilan de ses sorties.
        </p>
      )}
    </section>
  );
}
