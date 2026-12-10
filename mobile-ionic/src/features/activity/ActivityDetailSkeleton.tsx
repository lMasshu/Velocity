import "./ActivityDetailSkeleton.css";

const LOADING_LABEL = "Chargement de la sortie";

/** Chargement du détail : la silhouette du titre, de la carte et des chiffres. */
export default function ActivityDetailSkeleton() {
  return (
    <div
      className="sq-activity-detail-skeleton"
      role="status"
      aria-label={LOADING_LABEL}
    >
      <span className="sq-visually-hidden">{LOADING_LABEL}</span>
      <div className="sq-activity-detail-skeleton-layout" aria-hidden="true">
        <div className="sq-activity-detail-skeleton-heading">
          <span className="sq-skeleton sq-activity-detail-skeleton-title" />
          <span className="sq-skeleton sq-activity-detail-skeleton-line" />
          <span className="sq-skeleton sq-activity-detail-skeleton-line sq-activity-detail-skeleton-line--short" />
        </div>
        <span className="sq-skeleton sq-activity-detail-skeleton-map" />
        <div className="sq-card sq-activity-detail-skeleton-stats">
          <span className="sq-skeleton sq-activity-detail-skeleton-lead" />
          <span className="sq-skeleton sq-activity-detail-skeleton-big" />
          <span className="sq-skeleton sq-activity-detail-skeleton-big" />
          <span className="sq-skeleton sq-activity-detail-skeleton-small" />
          <span className="sq-skeleton sq-activity-detail-skeleton-small" />
          <span className="sq-skeleton sq-activity-detail-skeleton-small" />
          <span className="sq-skeleton sq-activity-detail-skeleton-small" />
        </div>
      </div>
    </div>
  );
}
