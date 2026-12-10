import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { useLocation, useNavigate } from "react-router-dom";
import { apiClient } from "../../services/apiClient";
import {
  privacyKinds,
  privacyStatuses,
  type PrivacyKind,
  type PrivacyRequest,
} from "../../services/privacyRequests";
import "./Settings.css";
import "./PrivacyRequests.css";

const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" });

type PrivacyConfiguration = Awaited<
  ReturnType<typeof apiClient.getPrivacyConfiguration>
>;

type Load<T> =
  | { state: "loading" }
  | { state: "ready"; value: T }
  | { state: "error"; message: string };

/** Message lisible : un délai dépassé ou un réseau coupé ne doit pas afficher une erreur technique. */
function describeFailure(failure: unknown, fallback: string): string {
  if (failure instanceof DOMException && failure.name === "TimeoutError")
    return "Le serveur ne répond pas. Vérifiez votre connexion puis réessayez.";
  if (failure instanceof TypeError)
    return "Connexion impossible. Vérifiez votre réseau puis réessayez.";
  if (failure instanceof Error && failure.message) return failure.message;
  return fallback;
}

function isAbort(failure: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted &&
    !(failure instanceof DOMException && failure.name === "TimeoutError")
  );
}

/**
 * Demandes RGPD du membre. Rendue dans l'IonPage stable de la route (voir App.tsx) :
 * ne pas y remettre d'IonPage, sinon Ionic laisse la page imbriquée invisible.
 */
export default function PrivacyRequests() {
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const [kind, setKind] = useState<PrivacyKind>(
    new URLSearchParams(search).get("demande") === "suppression"
      ? "erasure"
      : "access",
  );
  const [detail, setDetail] = useState("");
  const [configuration, setConfiguration] = useState<
    Load<PrivacyConfiguration>
  >({ state: "loading" });
  const [history, setHistory] = useState<Load<PrivacyRequest[]>>({
    state: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const token = new URLSearchParams(hash.slice(1)).get("confirmation");

  useEffect(() => {
    const control = new AbortController();
    setConfiguration({ state: "loading" });
    apiClient
      .getPrivacyConfiguration(control.signal)
      .then((config) => {
        if (!control.signal.aborted)
          setConfiguration({ state: "ready", value: config });
      })
      .catch((failure: unknown) => {
        if (isAbort(failure, control.signal)) return;
        setConfiguration({
          state: "error",
          message: describeFailure(
            failure,
            "Impossible de charger ce service.",
          ),
        });
      });
    return () => control.abort();
  }, [attempt]);

  const enabled =
    configuration.state === "ready" && configuration.value.enabled;

  const loadHistory = useCallback(async (signal?: AbortSignal) => {
    setHistory({ state: "loading" });
    try {
      const loaded = await apiClient.getPrivacyRequests(signal);
      if (!signal?.aborted) setHistory({ state: "ready", value: loaded });
    } catch (failure) {
      if (signal && isAbort(failure, signal)) return;
      setHistory({
        state: "error",
        message: describeFailure(
          failure,
          "Impossible de charger vos demandes.",
        ),
      });
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const control = new AbortController();
    void loadHistory(control.signal);
    return () => control.abort();
  }, [enabled, loadHistory]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const { status } = await apiClient.submitPrivacyRequest(kind, detail);
      setDetail("");
      setMessage(
        status === "confirmation_pending"
          ? "Ouvrez le lien reçu par e-mail pour confirmer votre demande."
          : "Votre demande a été enregistrée.",
      );
      void loadHistory();
    } catch (failure) {
      // Le texte saisi est conservé pour pouvoir renvoyer la demande.
      setError(describeFailure(failure, "La demande n’a pas pu être envoyée."));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (busy || !token) return;
    setBusy(true);
    setError("");
    try {
      await apiClient.confirmPrivacyErasure(token);
      navigate({ search, hash: "" }, { replace: true });
      setMessage(
        "Votre demande de suppression est confirmée. L’équipe doit encore la traiter.",
      );
      void loadHistory();
    } catch (failure) {
      setError(describeFailure(failure, "Impossible de confirmer la demande."));
    } finally {
      setBusy(false);
    }
  }

  async function sendSupplement(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const value = new FormData(form).get("supplement");
    if (typeof value !== "string" || !value.trim()) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await apiClient.addPrivacySupplement(id, value);
      form.reset();
      setMessage("Votre complément a été envoyé.");
      void loadHistory();
    } catch (failure) {
      setError(describeFailure(failure, "Impossible d’envoyer le complément."));
    } finally {
      setBusy(false);
    }
  }

  async function download(id: string) {
    if (busy) return;
    setError("");
    const webOrigin =
      configuration.state === "ready" ? configuration.value.webOrigin : null;
    setBusy(true);
    try {
      if (Capacitor.isNativePlatform()) {
        if (!webOrigin) {
          setError("Le téléchargement nécessite la version web de Velocity.");
          return;
        }
        await Browser.open({ url: new URL("/mes-donnees", webOrigin).href });
        return;
      }
      const file = await apiClient.downloadPrivacyExport(id);
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "velocity-donnees.json";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(describeFailure(failure, "Impossible de télécharger l’export."));
    } finally {
      setBusy(false);
    }
  }

  const config = configuration.state === "ready" ? configuration.value : null;

  return (
    <>
      <IonHeader className="top-bar">
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton
              defaultHref="/parametres/confidentialite"
              text=""
              aria-label="Retour"
            />
          </IonButtons>
          <IonTitle>
            <h1 className="settings-title">Mes données</h1>
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="settings-page-content">
        <main className="settings-container privacy-page">
          <p className="privacy-intro">
            Consultez, corrigez ou supprimez les données liées à votre compte.
            Chaque demande reçoit une réponse dans l’application.
          </p>

          {configuration.state === "loading" && (
            <p className="privacy-state" role="status" aria-live="polite">
              <span className="privacy-spinner" aria-hidden="true" />
              Chargement du service…
            </p>
          )}

          {configuration.state === "error" && (
            <div className="privacy-state privacy-state--error" role="alert">
              <p>{configuration.message}</p>
              <button
                type="button"
                className="privacy-button privacy-button--secondary"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Réessayer
              </button>
            </div>
          )}

          {config?.pilot && (
            <p className="privacy-notice">
              Recette : utilisez uniquement un compte de test autorisé.
            </p>
          )}

          {config?.enabled === false && (
            <p className="privacy-notice">
              Les demandes en ligne ne sont pas encore ouvertes.
              {config.contact
                ? " Vous pouvez écrire à l’adresse ci-dessous."
                : ""}
            </p>
          )}

          {config?.enabled && (
            <>
              {token && !message && (
                <section
                  className="privacy-card privacy-card--warning"
                  aria-labelledby="privacy-confirm-title"
                >
                  <h2 id="privacy-confirm-title">Confirmer la suppression</h2>
                  <p>
                    Confirmez que vous avez demandé la suppression de votre
                    compte. L’accès sera bloqué dès la validation par l’équipe.
                  </p>
                  <button
                    type="button"
                    className="privacy-button privacy-button--danger"
                    disabled={busy}
                    onClick={() => void confirm()}
                  >
                    Confirmer la demande de suppression
                  </button>
                </section>
              )}

              <section
                className="privacy-card"
                aria-labelledby="privacy-new-title"
              >
                <h2 id="privacy-new-title">Nouvelle demande</h2>
                <form
                  className="privacy-form"
                  onSubmit={(event) => void submit(event)}
                >
                  <div className="privacy-field">
                    <label htmlFor="privacy-kind">Type de demande</label>
                    <select
                      id="privacy-kind"
                      value={kind}
                      onChange={(event) =>
                        setKind(event.target.value as PrivacyKind)
                      }
                    >
                      {Object.entries(privacyKinds).map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="privacy-field">
                    <label htmlFor="privacy-detail">
                      Précisions <span>(facultatif)</span>
                    </label>
                    <textarea
                      id="privacy-detail"
                      rows={4}
                      maxLength={2000}
                      value={detail}
                      aria-describedby="privacy-detail-help"
                      onChange={(event) => setDetail(event.target.value)}
                    />
                    <p id="privacy-detail-help" className="privacy-help">
                      N’indiquez ni mot de passe ni donnée de santé.
                    </p>
                  </div>
                  {kind === "erasure" && (
                    <p className="privacy-help privacy-help--warning">
                      Un e-mail de confirmation vous sera envoyé. La suppression
                      est définitive une fois traitée.
                    </p>
                  )}
                  <button
                    type="submit"
                    className="privacy-button"
                    disabled={busy}
                  >
                    {busy ? "Envoi…" : "Envoyer ma demande"}
                  </button>
                </form>
              </section>

              {(message || error) && (
                <div className="privacy-feedback">
                  {message && (
                    <p className="privacy-feedback--ok" role="status">
                      {message}
                    </p>
                  )}
                  {error && (
                    <p className="privacy-feedback--error" role="alert">
                      {error}
                    </p>
                  )}
                </div>
              )}

              <section
                className="privacy-history"
                aria-labelledby="privacy-history"
                aria-busy={history.state === "loading"}
              >
                <h2 id="privacy-history">Mes demandes</h2>
                {history.state === "loading" && (
                  <p className="privacy-state" role="status">
                    <span className="privacy-spinner" aria-hidden="true" />
                    Chargement de vos demandes…
                  </p>
                )}
                {history.state === "error" && (
                  <div
                    className="privacy-state privacy-state--error"
                    role="alert"
                  >
                    <p>{history.message}</p>
                    <button
                      type="button"
                      className="privacy-button privacy-button--secondary"
                      onClick={() => void loadHistory()}
                    >
                      Réessayer
                    </button>
                  </div>
                )}
                {history.state === "ready" && history.value.length === 0 && (
                  <p className="privacy-empty">Aucune demande enregistrée.</p>
                )}
                {history.state === "ready" && history.value.length > 0 && (
                  <ul className="privacy-list">
                    {history.value.map((request) => (
                      <li key={request.id} className="privacy-card">
                        <div className="privacy-request-head">
                          <strong>{privacyKinds[request.kind]}</strong>
                          <span
                            className={`privacy-status privacy-status--${request.status}`}
                          >
                            {privacyStatuses[request.status]}
                          </span>
                        </div>
                        <p className="privacy-help">
                          Échéance :{" "}
                          {dateFormat.format(new Date(request.dueAt))}
                        </p>
                        {request.response && (
                          <blockquote className="privacy-response">
                            {request.response}
                          </blockquote>
                        )}
                        {request.status === "needs_information" && (
                          <form
                            className="privacy-form"
                            onSubmit={(event) =>
                              void sendSupplement(event, request.id)
                            }
                          >
                            <div className="privacy-field">
                              <label htmlFor={`supplement-${request.id}`}>
                                Votre complément
                              </label>
                              <textarea
                                id={`supplement-${request.id}`}
                                name="supplement"
                                rows={3}
                                maxLength={2000}
                                required
                              />
                            </div>
                            <button
                              type="submit"
                              className="privacy-button privacy-button--secondary"
                              disabled={busy}
                            >
                              Envoyer le complément
                            </button>
                          </form>
                        )}
                        {request.exportExpiresAt && (
                          <button
                            type="button"
                            className="privacy-button"
                            disabled={busy}
                            onClick={() => void download(request.id)}
                          >
                            Télécharger mes données
                            <small>
                              Disponible jusqu’au{" "}
                              {dateFormat.format(
                                new Date(request.exportExpiresAt),
                              )}
                            </small>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}

          {!config?.enabled && (message || error) && (
            <p
              className={
                error ? "privacy-feedback--error" : "privacy-feedback--ok"
              }
              role={error ? "alert" : "status"}
            >
              {error || message}
            </p>
          )}

          <footer className="privacy-footer">
            {config?.contact && (
              <p>
                Besoin d’aide ?{" "}
                <a href={`mailto:${config.contact}`}>{config.contact}</a>
              </p>
            )}
            <a href="/privacypolicy.html#droits">
              Politique de confidentialité et vos droits
            </a>
          </footer>
        </main>
      </IonContent>
    </>
  );
}
