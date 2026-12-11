import React, { useState } from "react";
import { IonIcon } from "@ionic/react";
import {
  checkmarkCircleOutline,
  closeCircleOutline,
  ellipse,
  flashOutline,
  hourglassOutline,
  personOutline,
  timeOutline,
} from "ionicons/icons";
import type { LiveRaid } from "../../data/liveRaid";
import {
  NEIGHBOUR_COUNTRIES,
  TERRITORY_SHAPES,
  type TerritoryShape,
} from "./territoryShapes";
import {
  collectiveChallengeScope,
  collectiveChallengeStateLabel,
  collectiveProgress,
  collectiveProgressLabel,
  collectiveProgressValueText,
  formatChallengePoints,
} from "../../services/collectiveChallenge";
import { formatMetricNumber } from "../../services/formatMetricNumber";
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
  /** Portée du défi : elle fixe la couleur de la barre. */
  scope?: LiveRaid["scope"];
  sensitivities?: string;
  /** Code INSEE de la région d'un défi régional : il choisit la silhouette. */
  regionCode?: string | null;
  /**
   * Image téléversée par l'administration. Sans elle, un défi national ou
   * régional affiche la silhouette de son territoire ; un événement n'a pas
   * de bannière.
   */
  imageUrl?: string;
  className?: string;
}

/** Espace insécable entre le nombre et « % ». */
const NBSP = " ";

/** Une icône par état : l'état reste lisible sans la couleur. */
const STATE_ICONS: Record<LiveRaid["status"], string> = {
  active: ellipse,
  completed: checkmarkCircleOutline,
  settling: hourglassOutline,
  expired: closeCircleOutline,
};

/** Ratio de la bannière (10:3), le même que celui des images. */
const BANNER_RATIO = 10 / 3;

/**
 * Ratio de la silhouette nationale : la France est presque carrée, un 10:3
 * la réduirait à un petit îlot au milieu d'une bande vide.
 */
const NATIONAL_RATIO = 4 / 3;

/** Cadre une emprise au ratio donné, avec une marge autour. */
function bannerViewBox(
  [x, y, width, height]: TerritoryShape["box"],
  minHeight: number,
  ratio: number,
): string {
  const h = Math.max(height * 1.08, (width * 1.05) / ratio, minHeight);
  const w = h * ratio;
  const cx = x + width / 2;
  const cy = y + height / 2;
  return [cx - w / 2, cy - h / 2, w, h].map(Math.round).join(" ");
}

/**
 * Silhouette du territoire : la France entière pour le défi national ; pour
 * un régional, la région remplie et ses voisines en pâle, qui la situent.
 */
const TerritoryBannerArt: React.FC<{ regionCode?: string | null }> = ({
  regionCode,
}) => {
  const region = regionCode ? TERRITORY_SHAPES[regionCode] : undefined;
  const france = TERRITORY_SHAPES.national;
  const neighbours = Object.entries(TERRITORY_SHAPES).filter(
    ([code]) => code !== "national" && code !== regionCode,
  );

  return (
    <svg
      className="sq-raid-boss-artwork sq-raid-boss-territory"
      style={region ? undefined : { aspectRatio: `${NATIONAL_RATIO}` }}
      viewBox={bannerViewBox(
        (region ?? france).box,
        region ? 220 : 0,
        region ? BANNER_RATIO : NATIONAL_RATIO,
      )}
      aria-hidden="true"
      focusable="false"
      data-territory={region ? regionCode : "national"}
    >
      {region ? (
        <>
          {/* Pays limitrophes en pâle, puis régions voisines : la région se situe. */}
          {Object.entries(NEIGHBOUR_COUNTRIES).map(([code, d]) => (
            <path key={code} className="sq-raid-boss-territory-other" d={d} />
          ))}
          {neighbours.map(([code, shape]) => (
            <path
              key={code}
              className="sq-raid-boss-territory-other"
              d={shape.d}
            />
          ))}
          <path className="sq-raid-boss-territory-main" d={region.d} />
        </>
      ) : (
        <>
          {/* Les pays voisins en pâle donnent la comparaison, comme les régions
              voisines d'un défi régional. */}
          {Object.entries(NEIGHBOUR_COUNTRIES).map(([code, d]) => (
            <path key={code} className="sq-raid-boss-territory-other" d={d} />
          ))}
          {/* Les 13 régions, séparées par le liseré, forment la France. */}
          {neighbours.map(([code, shape]) => (
            <path
              key={code}
              className="sq-raid-boss-territory-main"
              d={shape.d}
            />
          ))}
        </>
      )}
    </svg>
  );
};

const RaidBossBanner: React.FC<RaidBossBannerProps> = ({
  name,
  location,
  currentHp,
  maxHp,
  endsIn,
  status,
  scope,
  sensitivities,
  regionCode,
  imageUrl,
  className = "",
}) => {
  const challengeScope = collectiveChallengeScope({ scope });
  const progress = collectiveProgress({
    maxHealth: maxHp,
    currentHealth: currentHp,
    status,
  });
  const percentage = `${formatMetricNumber(progress.percent)}${NBSP}%`;
  // Une image introuvable retire la bannière au lieu de laisser un trou.
  const [failedImage, setFailedImage] = useState<string>();
  const artwork = imageUrl && failedImage !== imageUrl ? imageUrl : undefined;
  const showTerritory =
    !artwork &&
    (challengeScope === "national" ||
      (challengeScope === "regional" &&
        !!regionCode &&
        regionCode in TERRITORY_SHAPES));

  return (
    <div
      className={[
        "sq-card sq-raid-boss-card",
        `sq-raid-boss-card--${challengeScope}`,
        (artwork || showTerritory) && "sq-raid-boss-card--illustrated",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {artwork && (
        <img
          className="sq-raid-boss-artwork"
          src={artwork}
          alt=""
          loading="lazy"
          decoding="async"
          width={1200}
          height={360}
          onError={() => setFailedImage(artwork)}
        />
      )}
      {showTerritory && (
        <TerritoryBannerArt
          regionCode={challengeScope === "regional" ? regionCode : null}
        />
      )}

      <div className="sq-raid-boss-identity">
        <h4 className="sq-raid-boss-title">{name}</h4>
        <div className="sq-raid-boss-meta">
          <span className={`sq-raid-boss-state sq-raid-boss-state--${status}`}>
            <IonIcon icon={STATE_ICONS[status]} aria-hidden="true" />
            {collectiveChallengeStateLabel(status)}
          </span>
          {endsIn && (
            <p className="sq-raid-boss-detail">
              <IonIcon icon={timeOutline} aria-hidden="true" />
              {endsIn}
            </p>
          )}
        </div>
        {sensitivities && (
          <p className="sq-raid-boss-detail">
            <IonIcon icon={flashOutline} aria-hidden="true" />
            {sensitivities}
          </p>
        )}
      </div>

      <div className="sq-raid-boss-hp-section">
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
          <span className="sq-raid-hp-percent">{percentage}</span>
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
