import { FormEvent, useRef, useState } from "react";
import { IonIcon, IonSpinner } from "@ionic/react";
import { chevronBackOutline, eyeOffOutline, eyeOutline } from "ionicons/icons";
import { authErrorMessage } from "../../auth/authContext";
import { ApiError, apiClient } from "../../services/apiClient";
import { AuthFormValues, validateAuthField } from "./authForm";
import { PasswordStrength } from "./PasswordStrength";

const BackToLogin: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className="sq-auth-back" onClick={onClick}>
    <IonIcon icon={chevronBackOutline} aria-hidden="true" />
    Retour à la connexion
  </button>
);

const SubmitButton: React.FC<{
  busy: boolean;
  busyLabel: string;
  children: string;
}> = ({ busy, busyLabel, children }) => (
  <button
    type="submit"
    className="sq-auth-submit sq-morph-button"
    disabled={busy}
    aria-busy={busy}
    aria-label={busy ? busyLabel : undefined}
    data-busy={busy}
  >
    <span className="sq-morph-face">
      {busy ? <IonSpinner name="crescent" aria-label="Chargement" /> : children}
    </span>
  </button>
);

/** Demande d'un lien par e-mail : le message reçu est le même que l'adresse ait un compte ou non. */
export const ForgotPasswordForm: React.FC<{
  initialEmail: string;
  onBack: () => void;
}> = ({ initialEmail, onBack }) => {
  const [email, setEmail] = useState(initialEmail);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const submitting = useRef(false);
  const values: AuthFormValues = {
    username: "",
    email,
    password: "",
    confirm: "",
  };
  const emailError = touched
    ? validateAuthField("login", "email", values)
    : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    const problem = validateAuthField("login", "email", values);
    if (problem) {
      setTouched(true);
      setError(problem);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      setSent(await apiClient.requestPasswordReset(email.trim()));
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  return (
    <>
      <BackToLogin onClick={onBack} />
      <h2 id="auth-title" className="sq-auth-title">
        Mot de passe oublié
      </h2>
      {sent ? (
        <>
          <p className="sq-auth-notice" role="status">
            {sent}
          </p>
          <p className="sq-auth-intro">
            Le lien est valable 30 minutes. Pensez à vérifier vos courriers
            indésirables.
          </p>
        </>
      ) : (
        <form className="sq-auth-form" onSubmit={handleSubmit} noValidate>
          <p className="sq-auth-intro">
            Saisissez l’adresse e-mail de votre compte : vous recevrez un lien
            pour choisir un nouveau mot de passe.
          </p>
          <label className="sq-auth-field" htmlFor="forgot-email">
            <span id="forgot-email-label">E-mail</span>
            <input
              id="forgot-email"
              aria-labelledby="forgot-email-label"
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? "forgot-email-error" : undefined}
              type="email"
              name="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setTouched(true);
              }}
              onBlur={() => setTouched(true)}
              maxLength={254}
              required
            />
            {emailError && (
              <small
                id="forgot-email-error"
                className="sq-auth-field-error"
                aria-live="polite"
              >
                {emailError}
              </small>
            )}
          </label>
          {error && (
            <p className="sq-auth-error" role="alert">
              {error}
            </p>
          )}
          <SubmitButton busy={busy} busyLabel="Envoi du lien en cours">
            Envoyer le lien
          </SubmitButton>
        </form>
      )}
    </>
  );
};

/** Choix du nouveau mot de passe depuis le lien reçu par e-mail. */
export const NewPasswordForm: React.FC<{
  token: string | null;
  onDone: () => void;
  onRequestNewLink: () => void;
  onBack: () => void;
}> = ({ token, onDone, onRequestNewLink, onBack }) => {
  const [values, setValues] = useState<AuthFormValues>({
    username: "",
    email: "",
    password: "",
    confirm: "",
  });
  const [touched, setTouched] = useState<{
    password?: boolean;
    confirm?: boolean;
  }>({});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    token ? null : "Ce lien de réinitialisation est incomplet.",
  );
  const [linkInvalid, setLinkInvalid] = useState(!token);
  const submitting = useRef(false);
  const fieldError = (field: "password" | "confirm") =>
    touched[field] ? validateAuthField("register", field, values) : null;
  const update =
    (field: "password" | "confirm") =>
    (event: { target: { value: string } }) => {
      setValues((current) => ({ ...current, [field]: event.target.value }));
      setTouched((current) => ({ ...current, [field]: true }));
    };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current || !token) return;
    const problem =
      validateAuthField("register", "password", values) ??
      validateAuthField("register", "confirm", values);
    if (problem) {
      setTouched({ password: true, confirm: true });
      setError(problem);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await apiClient.resetPassword(token, values.password);
      onDone();
    } catch (err) {
      setError(authErrorMessage(err));
      if (err instanceof ApiError && err.code === "INVALID_RESET_TOKEN") {
        setLinkInvalid(true);
      }
      setBusy(false);
      submitting.current = false;
    }
  };

  return (
    <>
      <BackToLogin onClick={onBack} />
      <h2 id="auth-title" className="sq-auth-title">
        Choisir un nouveau mot de passe
      </h2>
      {linkInvalid ? (
        <div className="sq-auth-form">
          {error && (
            <p className="sq-auth-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="sq-auth-submit"
            onClick={onRequestNewLink}
          >
            Demander un nouveau lien
          </button>
        </div>
      ) : (
        <form className="sq-auth-form" onSubmit={handleSubmit} noValidate>
          <p className="sq-auth-intro">
            Les appareils connectés à votre compte seront déconnectés.
          </p>
          <div className="sq-auth-field">
            <label id="reset-password-label" htmlFor="reset-password">
              Nouveau mot de passe
            </label>
            <div className="sq-auth-password">
              <input
                id="reset-password"
                aria-labelledby="reset-password-label"
                aria-invalid={Boolean(fieldError("password"))}
                aria-describedby={
                  [
                    fieldError("password") ? "reset-password-error" : "",
                    values.password.length === 0 ? "reset-password-hint" : "",
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                type={showPassword ? "text" : "password"}
                name="new-password"
                autoComplete="new-password"
                value={values.password}
                onChange={update("password")}
                onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                maxLength={128}
                required
              />
              <button
                type="button"
                className="sq-auth-eye"
                onClick={() => setShowPassword((shown) => !shown)}
                aria-label={
                  showPassword
                    ? "Masquer le mot de passe"
                    : "Afficher le mot de passe"
                }
              >
                <IonIcon
                  icon={showPassword ? eyeOutline : eyeOffOutline}
                  aria-hidden="true"
                />
              </button>
            </div>
            {fieldError("password") && (
              <small
                id="reset-password-error"
                className="sq-auth-field-error"
                aria-live="polite"
              >
                {fieldError("password")}
              </small>
            )}
            <PasswordStrength
              password={values.password}
              hintId="reset-password-hint"
            />
          </div>
          <label className="sq-auth-field" htmlFor="reset-confirm">
            <span id="reset-confirm-label">Confirmer le mot de passe</span>
            <input
              id="reset-confirm"
              aria-labelledby="reset-confirm-label"
              aria-invalid={Boolean(fieldError("confirm"))}
              aria-describedby={
                fieldError("confirm") ? "reset-confirm-error" : undefined
              }
              type={showPassword ? "text" : "password"}
              name="confirm"
              autoComplete="new-password"
              value={values.confirm}
              onChange={update("confirm")}
              onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
              maxLength={128}
              required
            />
            {fieldError("confirm") && (
              <small
                id="reset-confirm-error"
                className="sq-auth-field-error"
                aria-live="polite"
              >
                {fieldError("confirm")}
              </small>
            )}
          </label>
          {error && (
            <p className="sq-auth-error" role="alert">
              {error}
            </p>
          )}
          <SubmitButton busy={busy} busyLabel="Enregistrement en cours">
            Enregistrer le mot de passe
          </SubmitButton>
        </form>
      )}
    </>
  );
};
