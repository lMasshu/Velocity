import React from "react";
import { IonIcon } from "@ionic/react";
import {
  checkmarkCircleOutline,
  peopleOutline,
  personOutline,
  timeOutline,
} from "ionicons/icons";
import type { LiveRaid } from "../data/liveRaid";
import {
  collectiveChallengeScope,
  collectiveChallengeScopeLabel,
  collectiveProgress,
  collectiveProgressLabel,
  collectiveProgressValueText,
  formatChallengePoints,
} from "../services/collectiveChallenge";
import { formatMetricNumber } from "../services/formatMetricNumber";
import "./RaidBossBanner.css";

/** Carte d'un défi collectif : objectif commun, progression et contribution. */
export interface RaidBossBannerProps {
  /** Nom du défi : territoire (« France », « Bretagne ») ou événement. */
  name: string;
  /** Contribution du joueur, déjà rédigée (« Ta contribution : 1 234 points »). */
  location: string;
  /** Points restant à atteindre (`currentHealth`). */
  currentHp: number;
  /** Objectif commun (`maxHealth`). */
  maxHp: number;
  /** Échéance ou résultat (« Fin dans 3 j 4 h »). */
  endsIn: string;
  /** Statut du serveur : seul `completed` affiche l'objectif atteint. */
  status: LiveRaid["status"];
  /** Portée du défi : elle fixe le badge et la couleur de la carte. */
  scope?: LiveRaid["scope"];
  sensitivities?: string;
  /** Image téléversée par l'administration : la carte n'embarque aucune illustration. */
  imageUrl?: string;
  className?: string;
}

/** Espace insécable entre le nombre et « % ». */
const NBSP = "\u00a0";

const RaidBossBanner: React.FC<RaidBossBannerProps> = ({
  name,
  location,
  currentHp,
  maxHp,
  endsIn,
  status,
  scope,
  sensitivities,
  imageUrl,
  className = "",
}) => {
  const progress = collectiveProgress({
    maxHealth: maxHp,
    currentHealth: currentHp,
    status,
  });
  const percentage = `${formatMetricNumber(progress.percent)}${NBSP}%`;

  return (
    <div
      className={[
        "sq-card sq-raid-boss-card",
        `sq-raid-boss-card--${collectiveChallengeScope({ scope })}`,
        imageUrl && "sq-raid-boss-card--illustrated",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        imageUrl
          ? ({ "--raid-artwork": `url("${imageUrl}")` } as React.CSSProperties)
          : undefined
      }
    >
      <div className="sq-raid-boss-header">
        {!imageUrl && (
          <span className="sq-raid-boss-emblem" aria-hidden="true">
            <IonIcon
              icon={progress.completed ? checkmarkCircleOutline : peopleOutline}
            />
          </span>
        )}
        <div className="sq-raid-boss-meta">
          <span className="sq-badge sq-raid-boss-scope">
            {collectiveChallengeScopeLabel({ scope })}
          </span>
          <span className="sq-badge sq-badge-muted sq-raid-boss-deadline">
            <IonIcon
              icon={progress.completed ? checkmarkCircleOutline : timeOutline}
              aria-hidden="true"
            />
            {endsIn}
          </span>
        </div>
      </div>

      <div className="sq-raid-boss-identity">
        <h3 className="sq-raid-boss-title">{name}</h3>
        <p className="sq-raid-boss-goal">
          Objectif commun : {formatChallengePoints(progress.target)}
        </p>
        {sensitivities && <p>{sensitivities}</p>}
      </div>

      <div className="sq-raid-boss-hp-section">
        <div className="sq-raid-boss-hp-info">
          <span className="sq-raid-hp-label">Progression collective</span>
          <span className="sq-raid-hp-percent sq-tabular">{percentage}</span>
        </div>

        {/* Le rôle va sur la piste, comme sur l'accueil : à 0 %, le remplissage
            n'a aucune largeur et un lecteur d'écran pourrait l'ignorer. */}
        <div
          className="sq-progress"
          role="progressbar"
          aria-label={collectiveProgressLabel({ name })}
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={collectiveProgressValueText(progress)}
        >
          <div
            className="sq-progress-bar sq-progress-raid"
            style={{ width: `${progress.percent}%` }}
          />
        </div>

        <div className="sq-raid-boss-hp-details sq-tabular">
          <span>
            {formatMetricNumber(progress.reached, { maximumFractionDigits: 0 })}{" "}
            / {formatChallengePoints(progress.target)}
          </span>
        </div>
      </div>

      <p className="sq-raid-boss-location">
        <IonIcon icon={personOutline} aria-hidden="true" />
        <span>{location}</span>
      </p>
    </div>
  );
};

export default RaidBossBanner;
