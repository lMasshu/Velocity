import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { IonButton } from "@ionic/react";
import { useEffect, useState } from "react";
import { apiClient, type StravaConnection } from "../services/apiClient";

export default function StravaSettingsSection() {
  const [connection, setConnection] = useState<StravaConnection>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void apiClient.getStravaConnection(controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) setConnection(value);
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

  if (!connection && !error) return null;

  const linked = Boolean(connection?.athleteId);
  const available = connection?.available !== false;
  const oauthFailed =
    new URLSearchParams(window.location.search).get("strava") === "failed";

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
    <section aria-labelledby="strava-settings-heading">
      <div className="settings-section-heading">
        <h2 id="strava-settings-heading">Strava</h2>
      </div>
      {linked && <p>Compte Strava connecté.</p>}
      <IonButton
        disabled={busy || !available}
        onClick={() => void changeConnection()}
      >
        {linked ? "Déconnecter Strava" : "Connecter Strava"}
      </IonButton>
      {connection?.available === false && (
        <p>Strava n’est pas configuré sur ce serveur.</p>
      )}
      {(error || (oauthFailed && !linked)) && (
        <p role="alert">{error ?? "La connexion Strava n’a pas abouti."}</p>
      )}
    </section>
  );
}
