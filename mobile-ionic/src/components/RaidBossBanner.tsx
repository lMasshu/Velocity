import React from "react";
import { IonIcon } from "@ionic/react";
import { flameOutline, locationOutline, timeOutline } from "ionicons/icons";
import "./RaidBossBanner.css";

export interface RaidBossBannerProps {
  name: string;
  location: string;
  currentHp: number;
  maxHp: number;
  endsIn: string;
  tier?: string;
  sensitivities?: string;
  description?: string;
  imageUrl?: string;
  regionCode?: string | null;
  onJoinRaid?: () => void;
  className?: string;
}

const regionalArtwork = import.meta.glob<string>(
  "../assets/raid-region-*.jpg",
  {
    eager: true,
    query: "?url",
    import: "default",
  },
);

const RaidBossBanner: React.FC<RaidBossBannerProps> = ({
  name,
  location,
  currentHp,
  maxHp,
  endsIn,
  tier = "Raid Régional",
  sensitivities,
  description,
  imageUrl,
  regionCode,
  onJoinRaid,
  className = "",
}) => {
  const percentage =
    maxHp > 0
      ? Math.max(0, Math.min(100, Math.round((currentHp / maxHp) * 100)))
      : 0;
  const percentageText = `${percentage}%`;
  const artworkClass =
    name === "Dragon des forêts" ? "sq-raid-boss-card--forest-dragon" : "";
  const image =
    imageUrl ??
    (regionCode
      ? regionalArtwork[`../assets/raid-region-${regionCode}.jpg`]
      : undefined);

  return (
    <div
      className={[
        "sq-card sq-raid-boss-card",
        artworkClass,
        (image || artworkClass) && "sq-raid-boss-card--illustrated",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        image
          ? ({ "--raid-artwork": `url("${image}")` } as React.CSSProperties)
          : undefined
      }
    >
      <div className="sq-raid-boss-header">
        <div className="sq-raid-boss-meta">
          <span className="sq-badge sq-badge-danger">
            <IonIcon icon={flameOutline} />
            {tier}
          </span>
          <span className="sq-badge sq-badge-muted">
            <IonIcon icon={timeOutline} />
            {endsIn}
          </span>
        </div>
      </div>

      <div className="sq-raid-boss-identity">
        <h3 className="sq-raid-boss-title">{name}</h3>
        <p className="sq-raid-boss-location">
          <IonIcon icon={locationOutline} />
          <span>{location}</span>
        </p>
        {description && <p>{description}</p>}
        {sensitivities && <p>{sensitivities}</p>}
      </div>

      <div className="sq-raid-boss-hp-section">
        <div className="sq-raid-boss-hp-info">
          <span className="sq-raid-hp-label">Points de Vie Globaux</span>
          <span className="sq-raid-hp-percent sq-tabular">
            {percentageText}
          </span>
        </div>

        <div className="sq-progress">
          <div
            className="sq-progress-bar sq-progress-raid"
            style={{ width: `${percentage}%` }}
            role="progressbar"
            aria-valuenow={percentage}
            aria-valuemin={0}
            aria-valuemax={100}
          />
        </div>

        <div className="sq-raid-boss-hp-details sq-tabular">
          <span>{currentHp.toLocaleString("fr-FR")} PV</span>
          <span>Max {maxHp.toLocaleString("fr-FR")} PV</span>
        </div>
      </div>

      {onJoinRaid && (
        <button
          type="button"
          className="sq-button-primary sq-raid-boss-cta"
          onClick={onJoinRaid}
        >
          Participer au Raid
        </button>
      )}
    </div>
  );
};

export default RaidBossBanner;
