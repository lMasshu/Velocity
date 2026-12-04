import React from "react";
import { IonIcon } from "@ionic/react";
import { lockClosedOutline, ribbonOutline } from "ionicons/icons";
import TrophyMedal from "./TrophyMedal";
import "./RpgBadgeCard.css";

export interface RpgBadgeCardProps {
  id?: string;
  name: string;
  description: string;
  icon?: string | null;
  trophyId?: string;
  unlocked?: boolean;
  unlockedAt?: string;
  category?: string;
  onClick?: () => void;
  className?: string;
  children?: React.ReactNode;
}

const RpgBadgeCard: React.FC<RpgBadgeCardProps> = ({
  name,
  description,
  icon,
  trophyId,
  unlocked = false,
  unlockedAt,
  onClick,
  className = "",
  children,
}) => {
  const visibleTrophyId = unlocked ? trophyId : undefined;

  return (
    <div
      className={`sq-card sq-badge-card ${unlocked ? "unlocked" : "locked"} ${onClick ? "sq-card-interactive" : ""} ${className}`.trim()}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      {(trophyId || icon !== null) && (
        <div
          className={`sq-badge-card-icon-wrapper${visibleTrophyId ? " sq-badge-card-trophy-wrapper" : ""}`}
        >
          {visibleTrophyId ? (
            <TrophyMedal id={visibleTrophyId} />
          ) : unlocked ? (
            <IonIcon
              icon={icon || ribbonOutline}
              className="sq-badge-card-icon"
            />
          ) : (
            <IonIcon
              icon={lockClosedOutline}
              className="sq-badge-card-icon locked-icon"
            />
          )}
        </div>
      )}

      <div className="sq-badge-card-content">
        <div className="sq-badge-card-header">
          <h4 className="sq-badge-card-title">{name}</h4>
          {unlocked ? (
            unlockedAt && (
              <span className="sq-badge sq-badge-gold">{unlockedAt}</span>
            )
          ) : (
            <span className="sq-badge sq-badge-muted">Verrouillé</span>
          )}
        </div>
        {description && <p className="sq-badge-card-desc">{description}</p>}
        {children}
      </div>
    </div>
  );
};

export default RpgBadgeCard;
