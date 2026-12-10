import { mapMarkerImage, type MapMarker } from "../../services/mapMarkers";
import "./MapMarkerPreview.css";

/** Aperçu d'un marqueur de carte (#168) : sa pastille, puis sa flèche orientée par le cap. */
export default function MapMarkerPreview({
  marker,
  className = "",
}: {
  marker: MapMarker;
  className?: string;
}) {
  return (
    <span className={`map-marker-preview ${className}`} aria-hidden="true">
      <img
        className="map-marker-preview-dot"
        src={mapMarkerImage(marker, "dot")}
        alt=""
      />
      <img
        className="map-marker-preview-arrow"
        src={mapMarkerImage(marker, "arrow")}
        alt=""
      />
    </span>
  );
}
