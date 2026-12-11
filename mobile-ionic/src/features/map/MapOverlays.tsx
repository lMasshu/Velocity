import { IonIcon } from "@ionic/react";
import {
  buildOutline,
  closeCircleOutline,
  locateOutline,
} from "ionicons/icons";
import type { ReactNode } from "react";

/**
 * Bannière posée sur la carte, sous la rangée des onglets (parcours suivi, point
 * d'intérêt), avec un bouton pour la fermer.
 */
export function MapInfoBanner({
  badge,
  title,
  detail,
  role,
  closeTitle,
  closeLabel,
  onClose,
}: {
  badge: string;
  title: ReactNode;
  detail?: ReactNode;
  role?: string;
  closeTitle: string;
  closeLabel?: string;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <div className="map-selected-poi-banner" role={role}>
      <div className="selected-poi-text">
        <span className="selected-poi-badge">{badge}</span>
        <strong>{title}</strong>
        {detail}
      </div>
      <button
        type="button"
        className="clear-pill-btn"
        onClick={onClose}
        aria-label={closeLabel}
        title={closeTitle}
      >
        <IonIcon icon={closeCircleOutline} />
      </button>
    </div>
  );
}

/**
 * Boutons flottants de la carte : panneau Admin (développement seulement) et
 * recentrage avec suivi de la position.
 */
export function MapFloatingActions({
  withLiveHud,
  adminActive,
  onToggleAdmin,
  isTrackingUser,
  onLocate,
}: {
  withLiveHud: boolean;
  adminActive: boolean;
  onToggleAdmin: () => void;
  isTrackingUser: boolean;
  onLocate: () => void;
}): React.JSX.Element {
  return (
    <div
      className={`map-floating-actions ${withLiveHud ? "with-live-hud" : ""}`}
    >
      {import.meta.env.DEV && (
        <button
          type="button"
          className={`fab-action-btn admin-btn ${adminActive ? "is-active" : ""}`}
          onClick={onToggleAdmin}
          title="Panneau Admin Télémétrie & Simulation"
          aria-label="Admin panel"
        >
          <IonIcon icon={buildOutline} />
        </button>
      )}

      <button
        type="button"
        className={`fab-action-btn locate-btn ${isTrackingUser ? "is-active" : ""}`}
        onClick={onLocate}
        title={
          isTrackingUser ? "Suivi GPS actif" : "Recentrer et suivre ma position"
        }
      >
        <IonIcon icon={locateOutline} />
      </button>
    </div>
  );
}
