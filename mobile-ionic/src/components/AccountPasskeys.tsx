import { useEffect, useRef, useState } from "react";
import { authErrorMessage } from "../auth/authContext";
import { createAndroidPasskey } from "../auth/createAndroidPasskey";
import { apiClient } from "../services/apiClient";

type Passkeys = Awaited<ReturnType<typeof apiClient.listPasskeys>>;
const formatDate = new Intl.DateTimeFormat("fr-FR");

export default function AccountPasskeys() {
  const [keys, setKeys] = useState<Passkeys>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string>();
  const actionPending = useRef(false);

  useEffect(() => {
    let active = true;
    void apiClient.listPasskeys().then(
      (items) => {
        if (active) setKeys(items);
      },
      (cause: unknown) => {
        if (active) setError(authErrorMessage(cause));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const run = async (action: () => Promise<unknown>) => {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
      setSelected(undefined);
      setKeys(await apiClient.listPasskeys());
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  };

  return (
    <section aria-label="Clés d’accès">
      <h3>Clés d’accès</h3>
      {error && <p role="alert">{error}</p>}
      {!keys && !error && <p role="status">Chargement des clés d’accès…</p>}
      {keys?.length === 0 && <p>Aucune clé d’accès enregistrée.</p>}
      {keys && keys.length > 0 && (
        <ul className="account-methods">
          {keys.map(({ id, createdAt }, index) => (
            <li key={id}>
              <span>
                Clé {index + 1} · {formatDate.format(new Date(createdAt))}
              </span>
              {selected === id ? (
                <>
                  <button
                    type="button"
                    className="account-photo-button"
                    disabled={busy}
                    onClick={() => void run(() => apiClient.removePasskey(id))}
                  >
                    Confirmer le retrait
                  </button>
                  <button
                    type="button"
                    className="account-photo-button is-secondary"
                    disabled={busy}
                    onClick={() => setSelected(undefined)}
                  >
                    Annuler
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="account-photo-button is-secondary"
                  disabled={busy}
                  aria-label={`Retirer la clé ${index + 1}`}
                  onClick={() => setSelected(id)}
                >
                  Retirer
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="account-photo-button"
        disabled={busy}
        onClick={() => void run(() => createAndroidPasskey())}
      >
        Créer une clé d’accès
      </button>
    </section>
  );
}
