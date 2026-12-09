import { useRef, useState } from "react";
import { IonIcon } from "@ionic/react";
import {
  cameraOutline,
  keyOutline,
  logOutOutline,
  logoGoogle,
  mailOutline,
  trashOutline,
} from "ionicons/icons";
import { apiClient, type PlayerProfileDto } from "../services/apiClient";
import { AvatarImageError, prepareAvatar } from "../services/avatarImage";
import PlayerAvatar from "./PlayerAvatar";
import AccountPasskeys from "./AccountPasskeys";
import { authErrorMessage } from "../auth/authContext";
import "./AccountSection.css";

export interface AccountSectionProps {
  player: PlayerProfileDto | null;
  onLogout?: () => void;
  passkeysAvailable?: boolean;
  onLinkGoogle?: (password: string) => Promise<void>;
  /** Recharge le compte après un changement de photo (pour l'afficher partout). */
  onAvatarChanged?: () => Promise<void> | void;
}

type AvatarStatus =
  | { state: "idle" }
  | { state: "saving"; message: string }
  | { state: "done"; message: string }
  | { state: "error"; message: string };

/** Identité et connexion dans les Paramètres, édition photo depuis le profil. */
const AccountSection: React.FC<AccountSectionProps> = ({
  player,
  onLogout,
  passkeysAvailable,
  onLinkGoogle,
  onAvatarChanged,
}) => {
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<AvatarStatus>({ state: "idle" });
  const busy = status.state === "saving";
  const hasPhoto = Boolean(player?.avatarUrl);
  const [confirmGoogle, setConfirmGoogle] = useState(false);
  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [googleLinkError, setGoogleLinkError] = useState<string>();
  const linking = useRef(false);

  const submitGoogleLink = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onLinkGoogle || linking.current) return;
    const form = event.currentTarget;
    const password = new FormData(form).get("password");
    if (typeof password !== "string" || !password) return;

    linking.current = true;
    setLinkingGoogle(true);
    setGoogleLinkError(undefined);
    form.reset();
    try {
      await onLinkGoogle(password);
    } catch (error) {
      setGoogleLinkError(authErrorMessage(error));
    } finally {
      linking.current = false;
      setLinkingGoogle(false);
    }
  };

  const run = async (
    working: string,
    action: () => Promise<void>,
    done: string,
  ) => {
    setStatus({ state: "saving", message: working });
    try {
      await action();
      await onAvatarChanged?.();
      setStatus({ state: "done", message: done });
    } catch (err) {
      setStatus({
        state: "error",
        message:
          err instanceof AvatarImageError
            ? err.message
            : err instanceof Error && err.message
              ? `Photo non enregistrée : ${err.message}`
              : "Photo non enregistrée, réessaie dans un instant.",
      });
    }
  };

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Permet de rechoisir le même fichier ensuite.
    event.target.value = "";
    if (!file) return;
    void run(
      "Envoi de la photo…",
      async () => {
        await apiClient.uploadAvatar(await prepareAvatar(file));
      },
      "Photo de profil mise à jour.",
    );
  };

  const removePhoto = () =>
    void run(
      "Suppression de la photo…",
      () => apiClient.deleteAvatar(),
      "Photo de profil retirée.",
    );

  return (
    <section
      aria-labelledby={onLogout ? "account-heading" : "profile-photo-heading"}
      className="account-section"
    >
      <div className="settings-section-heading">
        <h2 id={onLogout ? "account-heading" : "profile-photo-heading"}>
          {onLogout ? "Compte" : "Photo de profil"}
        </h2>
        {onLogout && <p>Le compte avec lequel vous êtes connecté.</p>}
      </div>

      <div className="account-card">
        <div className="account-identity">
          <PlayerAvatar
            username={player?.username ?? "?"}
            avatarUrl={player?.avatarUrl}
            frame={player?.equippedFrame}
            className="account-avatar"
          />
          <div className="account-names">
            <strong>{player?.username ?? "Chargement…"}</strong>
            {player && (
              <span className="account-email">
                <IonIcon icon={mailOutline} aria-hidden="true" />
                {player.email}
              </span>
            )}
          </div>
        </div>

        {player && !onLogout && (
          <div className="account-photo">
            <p className="account-photo-hint">
              Photo de profil, visible par les autres joueurs dans les listes
              d'amis et la communauté.
            </p>
            <div className="account-photo-actions">
              <button
                type="button"
                className="account-photo-button"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <IonIcon icon={cameraOutline} aria-hidden="true" />
                {hasPhoto ? "Changer la photo" : "Ajouter une photo"}
              </button>
              {hasPhoto && (
                <button
                  type="button"
                  className="account-photo-button is-secondary"
                  disabled={busy}
                  onClick={removePhoto}
                >
                  <IonIcon icon={trashOutline} aria-hidden="true" />
                  Retirer
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/*"
              className="account-photo-input"
              tabIndex={-1}
              aria-label="Choisir une photo de profil"
              data-testid="avatar-file-input"
              onChange={handleFile}
            />
            {status.state !== "idle" && (
              <p
                className={`account-photo-status is-${status.state}`}
                role={status.state === "error" ? "alert" : "status"}
              >
                {status.message}
              </p>
            )}
          </div>
        )}

        {player && onLogout && (
          <ul className="account-methods" aria-label="Moyens de connexion">
            {player.hasPassword && (
              <li>
                <IonIcon icon={keyOutline} aria-hidden="true" />
                E-mail et mot de passe
              </li>
            )}
            {player.googleLinked && (
              <li>
                <IonIcon icon={logoGoogle} aria-hidden="true" />
                Google
              </li>
            )}
          </ul>
        )}

        {player?.hasPassword &&
          !player.googleLinked &&
          onLinkGoogle &&
          (confirmGoogle ? (
            <form className="account-link-form" onSubmit={submitGoogleLink}>
              <label>
                Confirmer le mot de passe
                <input
                  type="password"
                  name="password"
                  autoComplete="new-password"
                  required
                  readOnly={linkingGoogle}
                />
              </label>
              {googleLinkError && (
                <p role="alert" className="account-link-error">
                  {googleLinkError}
                </p>
              )}
              <div className="account-link-actions">
                <button
                  type="submit"
                  className="account-photo-button"
                  disabled={linkingGoogle}
                >
                  {linkingGoogle ? "Association en cours…" : "Associer Google"}
                </button>
                <button
                  type="button"
                  className="account-photo-button is-secondary"
                  disabled={linkingGoogle}
                  onClick={() => {
                    setConfirmGoogle(false);
                    setGoogleLinkError(undefined);
                  }}
                >
                  Annuler
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              className="account-photo-button"
              onClick={() => setConfirmGoogle(true)}
            >
              Associer un compte Google
            </button>
          ))}

        {player && onLogout && passkeysAvailable && (
          <AccountPasskeys key={player.id} />
        )}

        {onLogout && (
          <button type="button" className="account-logout" onClick={onLogout}>
            <IonIcon icon={logOutOutline} aria-hidden="true" />
            Se déconnecter
          </button>
        )}
      </div>
    </section>
  );
};

export default AccountSection;
