import { useEffect, useId, useMemo, useState } from "react";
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
import "./PublishRouteModal.css";

type Preview =
  | { status: "loading" }
  | { status: "ready"; trace: RoutePosition[][] }
  /** Publication impossible (sortie non éligible, trop peu de tracé visible, déjà publiée). */
  | { status: "refused"; message: string }
  | { status: "error" };

export interface PublishRouteModalProps {
  isOpen: boolean;
  activityId: string;
  /** Tracé complet de ma sortie, dessiné en pointillés sous la partie publiée. */
  coordinates: TracePoint[];
  onClose: () => void;
  /** Parcours créé par l'API. */
  onPublished: (routeId: string) => void;
}

const NETWORK_ERROR =
  "Publication impossible pour le moment. Vérifiez votre connexion et réessayez.";
const RATE_LIMIT_ERROR =
  "Trop de publications d’affilée. Réessayez dans une minute.";
const MISSING_ACTIVITY_ERROR =
  "Cette sortie est introuvable. Elle a peut-être été supprimée.";

/** Refus de la publication dont l'API rédige le message, en français. */
const PUBLISH_REFUSAL_CODES = new Set([
  "INVALID_ROUTE_NAME",
  "ROUTE_NOT_ELIGIBLE",
  "ROUTE_TOO_SHORT_VISIBLE",
  "ROUTE_ALREADY_PUBLISHED",
  "ROUTE_PUBLISH_LIMIT",
]);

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

/**
 * Publier une de mes sorties dans la bibliothèque (#203) : un nom, et l'aperçu exact de ce
 * que verront les autres joueurs, calculé par le serveur avec mon réglage de la carte.
 */
export default function PublishRouteModal({
  isOpen,
  activityId,
  coordinates,
  onClose,
  onPublished,
}: PublishRouteModalProps) {
  const ids = useId();
  const [preview, setPreview] = useState<Preview>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setPreview({ status: "loading" });
    apiClient.getRoutePreview(activityId, controller.signal).then(
      (trace) => setPreview({ status: "ready", trace }),
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setPreview(
          reason instanceof ApiError && [404, 409, 422].includes(reason.status)
            ? { status: "refused", message: reason.message }
            : { status: "error" },
        );
      },
    );
    return () => controller.abort();
  }, [isOpen, activityId, attempt]);

  // Mémorisés : sans quoi chaque frappe dans le nom relancerait la projection de la carte.
  const fullTrace = useMemo(() => [{ points: coordinates }], [coordinates]);
  const publicTrace = useMemo(
    () =>
      preview.status === "ready"
        ? preview.trace.map((points) => ({ points }))
        : undefined,
    [preview],
  );

  const length = routeNameLength(name);
  const nameValid =
    length >= ROUTE_NAME_MIN_LENGTH && length <= ROUTE_NAME_MAX_LENGTH;
  const canPublish = preview.status === "ready" && nameValid && !sending;

  const reset = () => {
    setName("");
    setError(null);
    setSending(false);
  };

  const publish = async () => {
    if (!canPublish) return;
    setSending(true);
    setError(null);
    try {
      const routeId = await apiClient.publishRoute(activityId, name);
      reset();
      onPublished(routeId);
    } catch (reason) {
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
            Votre sortie rejoint la bibliothèque de parcours : les autres
            joueurs pourront la suivre. Ils voient son nom, son tracé, sa
            distance, son dénivelé et sa durée arrondis, jamais votre nom. Vos
            abonnés, qui voient les chiffres de vos sorties, pourraient
            toutefois la reconnaître.
          </p>

          <section
            className="sq-publish-route-preview"
            aria-labelledby={`${ids}-apercu`}
            aria-busy={preview.status === "loading"}
          >
            <h2 id={`${ids}-apercu`}>Ce que verront les autres joueurs</h2>
            {preview.status === "loading" && (
              <div className="sq-publish-route-map sq-skeleton-region">
                <span className="sq-visually-hidden" role="status">
                  Calcul de l’aperçu…
                </span>
              </div>
            )}
            {preview.status === "ready" && (
              <>
                <ActivityTrace
                  className="sq-publish-route-map"
                  portions={fullTrace}
                  sharedPortions={publicTrace}
                  label="Aperçu du parcours publié : partie visible en trait plein, partie masquée en pointillés"
                />
                <p className="sq-publish-route-muted">
                  En trait plein, le tracé publié. En pointillés, la partie
                  masquée autour de votre départ et de votre arrivée, à au moins
                  200 m, selon votre réglage de la carte.
                </p>
              </>
            )}
            {preview.status === "refused" && (
              <p className="sq-publish-route-refused" role="alert">
                {preview.message}
              </p>
            )}
            {preview.status === "error" && (
              <div className="sq-parcours-notice" role="alert">
                <p>Aperçu indisponible. Vérifiez votre connexion.</p>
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
            Vous pourrez retirer ce parcours à tout moment, depuis cette sortie
            ou depuis sa fiche.
          </p>
        </form>
      </IonContent>
    </IonModal>
  );
}
