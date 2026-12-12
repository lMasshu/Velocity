import { IonToggle } from "@ionic/react";
import { useEffect, useState } from "react";
import { ApiError, apiClient } from "../../services/apiClient";
import {
  isAndroidPush,
  nativePush,
  pushCategories,
  syncPush,
  type PushCategory,
  type PushPreferences,
} from "../../services/androidPush";

const labels = {
  messages: "Messages",
  quests: "Défis",
  raids: "Défis collectifs",
};

export default function PushSettingsSection({
  playerId,
}: {
  playerId: string;
}) {
  const [preferences, setPreferences] = useState<PushPreferences>();
  const [state, setState] =
    useState<Awaited<ReturnType<typeof nativePush.readState>>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isAndroidPush()) return;
    let active = true;
    const refresh = () => {
      void nativePush
        .readState()
        .then((value) => {
          if (active) setState(value);
        })
        .catch(() => {
          if (active) setError("Notifications système indisponibles.");
        });
    };
    refresh();
    void apiClient
      .pushPreferences()
      .then((value) => {
        if (active) setPreferences(value);
      })
      .catch((failure: unknown) => {
        if (active)
          setError(
            failure instanceof ApiError && failure.status === 404
              ? "Le serveur ne propose pas encore les notifications Android."
              : "Impossible de charger les préférences.",
          );
      });
    const listener = nativePush.addListener("resume", refresh);
    void listener.catch(() => undefined);
    return () => {
      active = false;
      void listener.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, []);

  if (!isAndroidPush()) return null;

  async function change(changes?: Partial<PushPreferences>) {
    const version = apiClient.authSessionVersion;
    const currentSession = () => apiClient.authSessionVersion === version;
    setBusy(true);
    setError("");
    try {
      if (
        !changes ||
        pushCategories.some((category) => changes[category] === true)
      ) {
        await nativePush.askPermission();
        if (!currentSession()) return;
        await nativePush.consent({ playerId });
      }
      if (!currentSession()) return;
      if (changes) setPreferences(await apiClient.pushPreferences(changes));
      if (!currentSession()) return;
      setState(await nativePush.readState());
      // Nom et contenu ne changent que le serveur : rien à resynchroniser sur l’appareil.
      if (
        currentSession() &&
        changes?.messageSender === undefined &&
        changes?.messageContent === undefined
      )
        await syncPush(playerId);
    } catch {
      setError(
        "Impossible de synchroniser les notifications Android. Réessaie.",
      );
    } finally {
      setBusy(false);
    }
  }

  function openSettings() {
    void nativePush
      .openSettings()
      .catch(() => setError("Impossible d’ouvrir les paramètres Android."));
  }

  const optedIn = state?.consentPlayer === playerId;
  const enabled = pushCategories.some((category) => preferences?.[category]);
  const blocked = state?.available && optedIn && !state.permission;
  const blockedChannels =
    state?.available &&
    optedIn &&
    state.permission &&
    pushCategories.some(
      (category) =>
        preferences?.[category] && !state.channels.includes(category),
    );

  return (
    <section aria-labelledby="push-settings-heading">
      <div className="settings-section-heading">
        <h2 id="push-settings-heading">Notifications</h2>
      </div>
      {state && !state.available && (
        <p>Notifications indisponibles dans cette version Android.</p>
      )}
      {pushCategories.map((category: PushCategory) => (
        <IonToggle
          key={category}
          className="settings-theme-toggle"
          justify="space-between"
          checked={preferences?.[category] ?? false}
          disabled={busy || !preferences || !state?.available}
          onIonChange={(event) => {
            void change({ [category]: event.detail.checked });
          }}
        >
          {labels[category]}
        </IonToggle>
      ))}
      {/* Libellés courts : celui d’un IonToggle ne revient jamais à la ligne et poussait
          l’interrupteur hors de la carte. Le détail passe en texte d’aide, lu avec lui. */}
      <h3 id="push-preview-heading" className="settings-subheading">
        Aperçu des messages
      </h3>
      <div role="group" aria-labelledby="push-preview-heading">
        <IonToggle
          className="settings-theme-toggle settings-toggle-described"
          justify="space-between"
          checked={preferences?.messageSender ?? false}
          disabled={busy || !preferences?.messages || !state?.available}
          helperText="La notification indique qui t’écrit."
          onIonChange={(event) => {
            void change({ messageSender: event.detail.checked });
          }}
        >
          Nom de l’expéditeur
        </IonToggle>
        {/* Sans le nom, le serveur n’envoie jamais le texte : un message sans auteur n’a pas de sens. */}
        <IonToggle
          className="settings-theme-toggle settings-toggle-described"
          justify="space-between"
          checked={preferences?.messageContent ?? false}
          disabled={
            busy ||
            !preferences?.messages ||
            !preferences.messageSender ||
            !state?.available
          }
          helperText="La notification montre tes messages non lus."
          onIonChange={(event) => {
            void change({ messageContent: event.detail.checked });
          }}
        >
          Contenu des messages
        </IonToggle>
      </div>
      {state?.available && enabled && !optedIn && (
        <button
          className="sq-button-secondary"
          type="button"
          disabled={busy}
          onClick={() => {
            void change();
          }}
        >
          Activer sur cet appareil
        </button>
      )}
      {(blocked || blockedChannels) && (
        <>
          <p>
            Autorise les notifications dans Paramètres Android → Applications →
            Velocity → Notifications.
          </p>
          <button
            className="sq-button-secondary"
            type="button"
            onClick={openSettings}
          >
            Ouvrir les paramètres Android
          </button>
        </>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  );
}
