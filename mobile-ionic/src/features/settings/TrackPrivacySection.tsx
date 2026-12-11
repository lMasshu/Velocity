import type { PlayerProfileDto } from "../../services/apiClient";
import {
  trackPrivacyOf,
  type TrackVisibility,
} from "../../services/trackPrivacy";
import PrivacyRadiusControl from "./PrivacyRadiusControl";
import {
  useTrackPrivacy,
  type TrackPrivacySaveStatus,
} from "./useTrackPrivacy";
// Mêmes cartes de choix que la visibilité du compte, juste au-dessus dans la page.
import "./AccountVisibilitySection.css";
import "./TrackPrivacySection.css";

export interface TrackPrivacySectionProps {
  player: PlayerProfileDto | null;
  /** Relit le compte après chaque réglage enregistré. */
  onChanged?: () => Promise<void> | void;
}

const OPTIONS: {
  id: TrackVisibility;
  label: string;
  description: string;
}[] = [
  {
    id: "owner",
    label: "Moi seulement",
    description:
      "Toi seul vois la carte de tes sorties. Tes abonnés voient quand même tes statistiques et tes courbes, sans aucune position.",
  },
  {
    // Rien sur le départ ici : avec le rayon « Aucun », il est visible (#210).
    id: "followers",
    label: "Mes abonnés",
    description:
      "Tes abonnés voient aussi la carte de tes sorties. Choisis ci-dessous ce que tu caches autour de ton départ et de ton arrivée. Si ton compte est privé, seuls tes amis la voient.",
  },
];

/** Texte de la zone de statut ; un échec s'annonce à part, comme une alerte. */
const STATUS_TEXT: Record<TrackPrivacySaveStatus, string> = {
  idle: "",
  saving: "Enregistrement…",
  saved: "Réglage enregistré.",
  error: "",
};

/**
 * Paramètres › Confidentialité : qui voit la carte des sorties du joueur (#120), et la
 * distance masquée autour du départ et de l'arrivée, pour ses abonnés et ses parcours de la
 * bibliothèque (#213). Le réglage vaut pour toutes ses sorties, anciennes comprises ; l'API
 * applique le masquage.
 */
const TrackPrivacySection: React.FC<TrackPrivacySectionProps> = ({
  player,
  onChanged,
}) => {
  const { value, status, select } = useTrackPrivacy(
    trackPrivacyOf(player),
    onChanged,
  );
  const statusText = STATUS_TEXT[status];

  return (
    <section
      className="track-privacy-section"
      aria-labelledby="track-privacy-heading"
    >
      <div className="settings-section-heading">
        <h2 id="track-privacy-heading">Carte de tes sorties</h2>
        <p>
          Choisis qui voit le tracé de tes sorties. Le réglage vaut pour toutes
          tes sorties, anciennes comprises.
        </p>
      </div>

      <div
        className="account-visibility-options"
        role="radiogroup"
        aria-label="Carte de tes sorties"
      >
        {OPTIONS.map((option) => {
          const checked = option.id === value.visibility;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={!player}
              className={`account-visibility-option${checked ? " is-selected" : ""}`}
              onClick={() => {
                if (!checked) select({ ...value, visibility: option.id });
              }}
            >
              <strong>{option.label}</strong>
              <span>{option.description}</span>
            </button>
          );
        })}
      </div>

      {/* Carte cachée, la distance vaut encore pour la bibliothèque de parcours (#213). */}
      <div className="track-privacy-radius">
        <PrivacyRadiusControl
          value={value.maskMeters}
          mapShown={value.visibility === "followers"}
          disabled={!player}
          onSelect={(maskMeters) => select({ ...value, maskMeters })}
        />
      </div>

      {/* Hauteur d'une ligne réservée : le statut apparaît sans rien décaler. */}
      <div className="track-privacy-feedback">
        {/* Toujours présente, pour que ses changements soient annoncés. */}
        <p className="track-privacy-status" role="status" aria-live="polite">
          {statusText ? (
            // La clé rejoue le fondu d'apparition à chaque nouveau statut.
            <span
              key={status}
              className={`track-privacy-status-text is-${status}`}
            >
              {statusText}
            </span>
          ) : null}
        </p>
        {status === "error" && (
          <p className="track-privacy-error" role="alert">
            Le réglage n'a pas pu être enregistré. Vérifie ta connexion, puis
            choisis à nouveau.
          </p>
        )}
      </div>
    </section>
  );
};

export default TrackPrivacySection;
