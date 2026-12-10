import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { IonButton } from "@ionic/react";
import { useEffect, useState } from "react";
import { apiClient, type StravaConnection } from "../../services/apiClient";

export default function StravaSettingsSection() {
  const [connection, setConnection] = useState<StravaConnection>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void apiClient.getStravaConnection(controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) {
            setConnection(value);
            setError(undefined);
          }
        },
        () => {
          if (!controller.signal.aborted)
            setError("Impossible de vérifier la connexion Strava.");
        },
      );
    };
    const listener = Capacitor.isNativePlatform()
      ? Browser.addListener("browserFinished", refresh)
      : undefined;
    refresh();
    return () => {
      controller.abort();
      void listener?.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, []);

  const loading = !connection && !error;
  const linked = Boolean(connection?.athleteId);
  const available = connection?.available !== false;
  const oauthFailed =
    new URLSearchParams(window.location.search).get("strava") === "failed";
  const failure =
    error ??
    (!loading && oauthFailed && !linked
      ? "La connexion Strava n’a pas abouti."
      : undefined);
  let notice = "Aucun compte Strava connecté.";
  if (loading) notice = "Vérification de la connexion…";
  else if (failure) notice = failure;
  else if (!available) notice = "Strava n’est pas configuré sur ce serveur.";
  else if (linked) notice = "Compte Strava connecté.";

  const changeConnection = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (linked) {
        await apiClient.disconnectStrava();
        setConnection({ available: true, athleteId: null });
      } else {
        const url = await apiClient.authorizeStrava();
        if (Capacitor.isNativePlatform()) {
          await Browser.open({ url });
        } else {
          window.location.assign(url);
        }
      }
    } catch {
      setError("Impossible de modifier la connexion Strava.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="strava-settings-heading" aria-busy={loading}>
      <div className="settings-section-heading">
        <h2 id="strava-settings-heading">Strava</h2>
      </div>
      <IonButton
        disabled={loading || busy || !available}
        onClick={() => void changeConnection()}
      >
        {linked ? "Déconnecter Strava" : "Connecter Strava"}
      </IonButton>
      <p className="settings-strava-status" role={failure ? "alert" : "status"}>
        {notice}
      </p>
    </section>
  );
}
