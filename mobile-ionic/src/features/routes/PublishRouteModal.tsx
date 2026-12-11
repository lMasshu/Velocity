import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonModal,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import ActivityTrace from "../../components/ActivityTrace";
import { ApiError, apiClient } from "../../services/apiClient";
import {
  ROUTE_NAME_MAX_LENGTH,
  ROUTE_NAME_MIN_LENGTH,
  routeNameLength,
  type RoutePosition,
} from "../../services/libraryRoutes";
import type { TracePoint } from "../../services/traceProjection";
import {
  publicationMaskMeters,
  type TrackMaskMeters,
  type TrackPrivacySettings,
} from "../../services/trackPrivacy";
import { MaskRadiusOptions } from "../settings/PrivacyRadiusControl";
import "./PublishRouteModal.css";

type Preview =
  /** Calcul en cours ; l'aperçu du rayon précédent reste affiché, estompé. */
  | { status: "loading"; previous: RoutePosition[][] | null }
  | { status: "ready"; trace: RoutePosition[][]; maskMeters: TrackMaskMeters }
  /** Trop peu de tracé visible une fois le départ et l'arrivée masqués : « Aucun » reste possible. */
  | { status: "too-short"; message: string }
  /**
   * Publication impossible (sortie non éligible, déjà publiée ou introuvable), ou distance
   * refusée parce que la carte a changé ailleurs (`maskChanged`) : le profil est alors relu.
   */
  | { status: "refused"; message: string; maskChanged?: boolean }
  | { status: "error" };

export interface PublishRouteModalProps {
  isOpen: boolean;
  activityId: string;
  /** Tracé complet de ma sortie, dessiné en pointillés sous la partie publiée. */
  coordinates: TracePoint[];
  /** Réglage de ma carte : il fixe la distance masquée du parcours publié (#213). */
  mapPrivacy: TrackPrivacySettings;
  onClose: () => void;
  /** Parcours créé par l'API. */
  onPublished: (routeId: string) => void;
  /**
   * Relit mon profil quand le serveur applique une autre distance que celle de `mapPrivacy`
   * (carte changée depuis un autre appareil) : la fenêtre repart de la nouvelle.
   */
  onMapOutdated?: () => Promise<void>;
}

const NETWORK_ERROR =
  "Publication impossible pour le moment. Vérifie ta connexion et réessaie.";
const RATE_LIMIT_ERROR =
  "Trop de publications d’affilée. Réessaie dans une minute.";
const MISSING_ACTIVITY_ERROR =
  "Cette sortie est introuvable. Elle a peut-être été supprimée.";
const TOO_SHORT_CODE = "ROUTE_TOO_SHORT_VISIBLE";
const MASK_CHANGED_CODE = "ROUTE_MASK_CHANGED";
/** Rien de visible : tout le tracé en pointillés. Constant, pour ne rien reprojeter. */
const NOTHING_VISIBLE: RoutePosition[][] = [];

/** Refus de la publication dont l'API rédige le message, en français. */
const PUBLISH_REFUSAL_CODES = new Set([
  "INVALID_ROUTE_NAME",
  "ROUTE_NOT_ELIGIBLE",
  TOO_SHORT_CODE,
  "ROUTE_ALREADY_PUBLISHED",
  "ROUTE_PUBLISH_LIMIT",
  // Carte changée depuis un autre appareil pendant que la fenêtre était ouverte (#213).
  MASK_CHANGED_CODE,
]);

const MASKED_LEGEND =
  "En trait plein, ce que verront les autres joueurs. En pointillés, la partie cachée autour de ton départ et de ton arrivée. La zone est décalée pour ne pas désigner ton domicile : elle couvre environ cette distance, entre la moitié et une fois et demie selon la direction.";
const SAME_ZONE_RULE =
  "C’est la distance de ta carte, 200 m au moins : tous les parcours tirés de tes sorties cachent la même zone, sinon on pourrait croiser deux zones et situer ton départ. Elle se règle dans Paramètres › Confidentialité, et ce parcours suivra ton réglage.";

/** Carte montrée aux abonnés avec 50 ou 100 m : une seconde zone, plus petite, à croiser. */
const otherZoneWarning = (mapMaskMeters: number) =>
  `Tes abonnés voient tes sorties avec ${mapMaskMeters} m cachés : un abonné qui reconnaît ce parcours pourrait croiser les deux zones et situer plus précisément ton départ. Une carte à 200 m ou plus l’évite.`;

interface PreviewNote {
  text: string;
  warning: boolean;
}

/**
 * Ce que la distance cochée montre aux autres joueurs, et ses risques. « Pas seulement par
 * tes abonnés » et le croisement des deux zones ne valent que si la carte leur est montrée,
 * avec une zone cachée.
 */
function radiusNotes(
  maskMeters: TrackMaskMeters,
  map: TrackPrivacySettings,
): PreviewNote[] {
  const mapShown = map.visibility === "followers";
  if (maskMeters === 0) {
    return [
      {
        text: `Le tracé sera publié en entier : ton départ et ton arrivée seront visibles par tous les joueurs${
          mapShown ? ", pas seulement par tes abonnés" : ""
        }.`,
        warning: true,
      },
    ];
  }

  const notes: PreviewNote[] = [
    { text: MASKED_LEGEND, warning: false },
    { text: SAME_ZONE_RULE, warning: false },
  ];
  if (mapShown && map.maskMeters > 0 && maskMeters !== map.maskMeters)
    notes.push({ text: otherZoneWarning(map.maskMeters), warning: true });
  return notes;
}

/**
 * Message d'un échec de publication. Seuls les refus métier gardent le texte de l'API :
 * une limite de débit ou une erreur du serveur renverraient « Too Many Requests » ou
 * « Erreur du serveur (500) ».
 */
function publishErrorMessage(reason: unknown): string {
  if (!(reason instanceof ApiError)) return NETWORK_ERROR;
  if (reason.status === 429) return RATE_LIMIT_ERROR;
  if (reason.code !== undefined && PUBLISH_REFUSAL_CODES.has(reason.code))
    return reason.message;
  if (reason.status === 404) return MISSING_ACTIVITY_ERROR;
  return NETWORK_ERROR;
}

/** État de l'aperçu après un refus de l'API, ou une erreur réseau. */
function previewFailure(reason: unknown): Preview {
  if (!(reason instanceof ApiError) || ![404, 409, 422].includes(reason.status))
    return { status: "error" };
  if (reason.code === TOO_SHORT_CODE)
    return { status: "too-short", message: reason.message };
  if (reason.code === MASK_CHANGED_CODE)
    return { status: "refused", message: reason.message, maskChanged: true };
  return { status: "refused", message: reason.message };
}

/**
 * Publier une de mes sorties dans la bibliothèque (#203) : un nom, le tracé masqué autour de
 * mon départ et de mon arrivée avec la distance de ma carte, 200 m au moins (#213), ou entier
 * avec « Aucun », et l'aperçu exact de ce que verront les autres joueurs, calculé par le
 * serveur.
 */
export default function PublishRouteModal({
  isOpen,
  activityId,
  coordinates,
  mapPrivacy,
  onClose,
  onPublished,
  onMapOutdated,
}: PublishRouteModalProps) {
  const ids = useId();
  const [preview, setPreview] = useState<Preview>({
    status: "loading",
    previous: null,
  });
  const [attempt, setAttempt] = useState(0);
  // « Aucun » n'est jamais présélectionné : une carte sans masquage, souvent cachée de toute
  // façon, ne doit pas publier mon départ à tous les joueurs d'un seul appui.
  const [wholeTrace, setWholeTrace] = useState(false);
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Dernier rappel reçu, lu par les effets sans les relancer quand le parent le recrée.
  const mapOutdated = useRef(onMapOutdated);
  useEffect(() => {
    mapOutdated.current = onMapOutdated;
  });

  const maskedMeters = publicationMaskMeters(mapPrivacy.maskMeters);
  const maskMeters: TrackMaskMeters = wholeTrace ? 0 : maskedMeters;

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setPreview((current) => ({
      status: "loading",
      previous:
        current.status === "ready"
          ? current.trace
          : current.status === "loading"
            ? current.previous
            : null,
    }));
    apiClient.getRoutePreview(activityId, maskMeters, controller.signal).then(
      (trace) => {
        if (!controller.signal.aborted)
          setPreview({ status: "ready", trace, maskMeters });
      },
      (reason: unknown) => {
        if (!controller.signal.aborted) setPreview(previewFailure(reason));
      },
    );
    return () => controller.abort();
  }, [isOpen, activityId, attempt, maskMeters]);

  // Distance refusée à l'aperçu : une fois le profil relu, la distance change et l'aperçu
  // ci-dessus repart, boutons compris. Une seule relecture par refus ; si le profil ne
  // change pas (réseau coupé), le refus et son message restent.
  const maskChanged =
    preview.status === "refused" && preview.maskChanged === true;
  useEffect(() => {
    if (maskChanged) mapOutdated.current?.().catch(() => undefined);
  }, [maskChanged]);

  // Mémorisés : sans quoi chaque frappe dans le nom relancerait la projection de la carte.
  const fullTrace = useMemo(() => [{ points: coordinates }], [coordinates]);
  const shownTrace =
    preview.status === "ready"
      ? preview.trace
      : preview.status === "loading"
        ? preview.previous
        : preview.status === "too-short"
          ? NOTHING_VISIBLE
          : null;
  const publicTrace = useMemo(
    () => shownTrace?.map((points) => ({ points })),
    [shownTrace],
  );

  const length = routeNameLength(name);
  const nameValid =
    length >= ROUTE_NAME_MIN_LENGTH && length <= ROUTE_NAME_MAX_LENGTH;
  // L'aperçu affiché doit être celui du rayon coché : c'est lui qui sera publié.
  const canPublish =
    preview.status === "ready" &&
    preview.maskMeters === maskMeters &&
    nameValid &&
    !sending;
  const notes =
    preview.status === "ready" || preview.status === "loading"
      ? radiusNotes(maskMeters, mapPrivacy)
      : [];
  const notesId = `${ids}-legende`;

  const reset = () => {
    setName("");
    setWholeTrace(false);
    setPreview({ status: "loading", previous: null });
    setError(null);
    setSending(false);
  };

  const publish = async () => {
    if (!canPublish || preview.status !== "ready") return;
    setSending(true);
    setError(null);
    try {
      const routeId = await apiClient.publishRoute(
        activityId,
        name,
        preview.maskMeters,
      );
      reset();
      onPublished(routeId);
    } catch (reason) {
      // L'aperçu se relance avec la nouvelle distance ; le message dit pourquoi.
      if (reason instanceof ApiError && reason.code === MASK_CHANGED_CODE)
        mapOutdated.current?.().catch(() => undefined);
      setError(publishErrorMessage(reason));
      setSending(false);
    }
  };

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={() => {
        reset();
        onClose();
      }}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>Publier le parcours</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>Annuler</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="sq-publish-route-content">
        <form
          className="sq-publish-route-form"
          onSubmit={(event) => {
            event.preventDefault();
            void publish();
          }}
        >
          <p className="sq-publish-route-intro">
            Ta sortie rejoint la bibliothèque de parcours : les autres joueurs
            pourront la suivre. Ils voient son nom, son tracé, sa distance, son
            dénivelé et sa durée arrondis, jamais ton nom. Tes abonnés, qui
            voient les chiffres de tes sorties, pourraient toutefois la
            reconnaître.
          </p>

          <section
            className="sq-publish-route-preview"
            aria-labelledby={`${ids}-apercu`}
          >
            <h2 id={`${ids}-apercu`}>Ce que verront les autres joueurs</h2>

            {preview.status !== "refused" && (
              <MaskRadiusOptions
                value={maskMeters}
                options={[0, maskedMeters]}
                onSelect={(meters) => setWholeTrace(meters === 0)}
                describedBy={notes.length > 0 ? notesId : undefined}
              />
            )}

            {preview.status === "loading" && (
              <span className="sq-visually-hidden" role="status">
                Calcul de l’aperçu…
              </span>
            )}
            {/* Seule la carte est occupée : les boutons du rayon restent lus et utilisables. */}
            <div aria-busy={preview.status === "loading"}>
              {publicTrace ? (
                <ActivityTrace
                  className={`sq-publish-route-map${
                    preview.status === "loading" ? " is-updating" : ""
                  }`}
                  portions={fullTrace}
                  sharedPortions={publicTrace}
                  label="Aperçu du parcours publié : partie visible en trait plein, partie masquée en pointillés"
                />
              ) : (
                preview.status === "loading" && (
                  <div className="sq-publish-route-map sq-skeleton-region" />
                )
              )}
            </div>

            {notes.length > 0 && (
              <div id={notesId} className="sq-publish-route-notes">
                {notes.map((note) => (
                  <p
                    key={note.text}
                    className={
                      note.warning
                        ? "sq-publish-route-warning"
                        : "sq-publish-route-muted"
                    }
                  >
                    {note.text}
                  </p>
                ))}
              </div>
            )}
            {(preview.status === "too-short" ||
              preview.status === "refused") && (
              <p className="sq-publish-route-refused" role="alert">
                {preview.message}
              </p>
            )}
            {preview.status === "error" && (
              <div className="sq-parcours-notice" role="alert">
                <p>Aperçu indisponible. Vérifie ta connexion.</p>
                <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                  Réessayer
                </button>
              </div>
            )}
          </section>

          <label className="sq-publish-route-label" htmlFor={`${ids}-nom`}>
            Nom du parcours
          </label>
          <input
            id={`${ids}-nom`}
            className="sq-publish-route-input"
            value={name}
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Ex. : Boucle du parc de la Hotoie"
            aria-describedby={`${ids}-compte`}
            aria-invalid={name.length > 0 && !nameValid}
            disabled={preview.status === "refused"}
            onChange={(event) => setName(event.target.value)}
          />
          <p
            id={`${ids}-compte`}
            className={`sq-publish-route-count${
              length > ROUTE_NAME_MAX_LENGTH ? " is-over" : ""
            }`}
          >
            {ROUTE_NAME_MIN_LENGTH} à {ROUTE_NAME_MAX_LENGTH} caractères ·{" "}
            {length} / {ROUTE_NAME_MAX_LENGTH}
          </p>

          {error && (
            <p className="sq-publish-route-refused" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="sq-button-primary sq-publish-route-submit"
            disabled={!canPublish}
          >
            {sending ? "Publication…" : "Publier le parcours"}
          </button>
          <p className="sq-publish-route-muted">
            Tu pourras retirer ce parcours à tout moment, depuis cette sortie ou
            depuis sa fiche.
          </p>
        </form>
      </IonContent>
    </IonModal>
  );
}
