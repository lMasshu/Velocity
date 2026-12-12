import { FormEvent, useRef, useState } from "react";
import { IonContent, IonIcon, IonPage, IonSpinner } from "@ionic/react";
import {
  chevronBackOutline,
  eyeOffOutline,
  eyeOutline,
  mailOutline,
} from "ionicons/icons";
import { authErrorMessage, useAuth } from "../../auth/authContext";
import {
  AuthFormValues as FormValues,
  AuthMode as Mode,
  validateAuthForm,
  validateAuthField,
} from "./authForm";
import { PasswordStrength } from "./PasswordStrength";
import { ForgotPasswordForm, NewPasswordForm } from "./PasswordResetForms";
import {
  isPasswordResetPage,
  leavePasswordResetPage,
  readPasswordResetToken,
} from "./passwordResetLink";
import { LegalConsent } from "../../components/LegalLinks";
import "./AuthPage.css";
import { segmentStyle } from "../../components/segmentIndicator";

const GoogleLogo: React.FC = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
    />
  </svg>
);

const AuthBrand: React.FC = () => (
  <header className="sq-auth-brand">
    <img
      className="sq-auth-logo"
      src="/branding/velocity-icon.svg"
      alt=""
      width="64"
      height="64"
    />
    <h1>Velocity</h1>
    <p>Chaque sortie te fait progresser</p>
  </header>
);

/** Écran « Mot de passe oublié » (demande du lien) ou « Nouveau mot de passe » (lien ouvert). */
type RecoveryView = "forgot" | "reset" | null;

const PASSWORD_CHANGED =
  "Mot de passe modifié. Connecte-toi avec ton nouveau mot de passe.";

const AuthPage: React.FC<{
  /** Appelé quand on quitte la page ouverte par le lien de réinitialisation. */
  onLeavePasswordReset?: () => void;
}> = ({ onLeavePasswordReset }) => {
  const {
    status,
    logout,
    login,
    register,
    loginWithGoogle,
    loginWithStoredPassword,
    googleAvailable,
    androidCredentialSelector,
  } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [recovery, setRecovery] = useState<RecoveryView>(() =>
    isPasswordResetPage() ? "reset" : null,
  );
  const [resetToken] = useState(() => readPasswordResetToken());
  const [notice, setNotice] = useState<string | null>(null);
  // Inscription : choix du moyen (Google ou e-mail) avant d'afficher le formulaire.
  const [registerWithEmail, setRegisterWithEmail] = useState(false);
  const [values, setValues] = useState<FormValues>({
    username: "",
    email: "",
    password: "",
    confirm: "",
  });
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<"form" | "google" | "quick" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [credentialHint, setCredentialHint] = useState<string | null>(null);
  const [touched, setTouched] = useState<
    Partial<Record<keyof FormValues, boolean>>
  >({});
  const submitting = useRef(false);
  const fieldError = (field: keyof FormValues) =>
    touched[field] ? validateAuthField(mode, field, values) : null;
  const fieldProps = (field: keyof FormValues) => ({
    "aria-labelledby": `auth-${field}-label`,
    "aria-invalid": Boolean(fieldError(field)),
    "aria-describedby": fieldError(field) ? `auth-${field}-error` : undefined,
    onBlur: () => setTouched((current) => ({ ...current, [field]: true })),
  });
  const fieldMessage = (field: keyof FormValues) =>
    fieldError(field) ? (
      <small
        id={`auth-${field}-error`}
        className="sq-auth-field-error"
        aria-live="polite"
      >
        {fieldError(field)}
      </small>
    ) : null;

  const isRegister = mode === "register";
  const showRegisterChoice =
    isRegister && googleAvailable && !registerWithEmail;

  const update =
    (field: keyof FormValues) => (event: { target: { value: string } }) => {
      setValues((current) => ({ ...current, [field]: event.target.value }));
      setTouched((current) => ({ ...current, [field]: true }));
    };

  const switchMode = (next: Mode) => {
    if (submitting.current) return;
    setMode(next);
    setRegisterWithEmail(false);
    setShowPassword(false);
    setTouched({});
    setError(null);
    setNotice(null);
    setCredentialHint(null);
    setValues((current) => ({ ...current, password: "", confirm: "" }));
  };

  const leaveRecovery = (next: RecoveryView = null) => {
    if (recovery === "reset") {
      leavePasswordResetPage();
      onLeavePasswordReset?.();
    }
    switchMode("login");
    setRecovery(next);
  };

  const handlePasswordChanged = () => {
    if (status === "authenticated") {
      // Le serveur a fermé toutes les sessions, celle-ci comprise. Cette page reste
      // affichée jusqu'à la fin de la déconnexion, puis l'écran de connexion la remplace.
      logout();
      leavePasswordResetPage();
      switchMode("login");
      setRecovery(null);
    } else {
      leaveRecovery();
    }
    setNotice(PASSWORD_CHANGED);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    const problem = validateAuthForm(mode, values);
    if (problem) {
      setTouched({
        username: true,
        email: true,
        password: true,
        confirm: true,
      });
      setError(problem);
      return;
    }
    submitting.current = true;
    setBusy("form");
    setError(null);
    setNotice(null);
    setCredentialHint(null);
    try {
      if (isRegister) {
        await register({
          username: values.username.trim(),
          email: values.email.trim(),
          password: values.password,
        });
      } else {
        await login(values.email.trim(), values.password);
      }
    } catch (err) {
      setError(authErrorMessage(err));
      setBusy(null);
      submitting.current = false;
    }
  };

  const handleGoogle = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy("google");
    setError(null);
    setCredentialHint(null);
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(null);
      submitting.current = false;
    }
  };

  const handleQuickSignIn = async () => {
    if (submitting.current || !loginWithStoredPassword) return;
    submitting.current = true;
    setBusy("quick");
    setError(null);
    setCredentialHint(null);
    try {
      const result = await loginWithStoredPassword();
      if (result === "signedIn") return;
      if (result === "noCredential") {
        setCredentialHint(
          "Aucun identifiant enregistré pour cette application.",
        );
      } else if (result === "unavailable") {
        setCredentialHint("Le gestionnaire d’identifiants est indisponible.");
      }
    } catch (err) {
      setError(authErrorMessage(err));
    }
    setBusy(null);
    submitting.current = false;
  };

  if (recovery !== null) {
    return (
      <IonPage>
        <IonContent fullscreen className="sq-auth-content">
          <main className="sq-auth-container">
            <AuthBrand />
            <section className="sq-auth-card" aria-labelledby="auth-title">
              {recovery === "forgot" ? (
                <ForgotPasswordForm
                  initialEmail={values.email}
                  onBack={() => leaveRecovery()}
                />
              ) : (
                <NewPasswordForm
                  token={resetToken}
                  onDone={handlePasswordChanged}
                  onRequestNewLink={() => leaveRecovery("forgot")}
                  onBack={() => leaveRecovery()}
                />
              )}
            </section>
            <LegalConsent />
          </main>
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <IonContent fullscreen className="sq-auth-content">
        <main className="sq-auth-container">
          <AuthBrand />

          <section className="sq-auth-card" aria-labelledby="auth-title">
            <div
              className="sq-auth-switch"
              role="tablist"
              aria-label="Connexion ou inscription"
              style={segmentStyle(2, isRegister ? 1 : 0)}
            >
              <span className="sq-segment-indicator" aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={!isRegister}
                className={!isRegister ? "is-active" : ""}
                onClick={() => switchMode("login")}
              >
                Connexion
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isRegister}
                className={isRegister ? "is-active" : ""}
                onClick={() => switchMode("register")}
              >
                Inscription
              </button>
            </div>

            <h2 id="auth-title" className="sq-auth-title">
              {isRegister ? "Créer un compte" : "Se connecter"}
            </h2>

            {!isRegister && notice && (
              <p className="sq-auth-notice" role="status">
                {notice}
              </p>
            )}

            {!isRegister && loginWithStoredPassword && (
              <>
                <button
                  type="button"
                  className="sq-auth-quick"
                  onClick={handleQuickSignIn}
                  disabled={busy !== null}
                  aria-busy={busy === "quick"}
                >
                  {androidCredentialSelector
                    ? "Connexion rapide"
                    : "Utiliser un mot de passe enregistré"}
                </button>
                {credentialHint && (
                  <p className="sq-auth-credential-hint" role="status">
                    {credentialHint}
                  </p>
                )}
                <div className="sq-auth-divider" aria-hidden="true">
                  <span>ou</span>
                </div>
              </>
            )}

            {showRegisterChoice && (
              <div className="sq-auth-choice">
                <button
                  type="button"
                  className="sq-auth-choice-button sq-auth-choice-button--google"
                  onClick={handleGoogle}
                  disabled={busy !== null}
                  aria-busy={busy === "google"}
                >
                  {busy === "google" ? (
                    <IonSpinner name="crescent" aria-label="Chargement" />
                  ) : (
                    <GoogleLogo />
                  )}
                  <span>S’inscrire avec Google</span>
                </button>
                <button
                  type="button"
                  className="sq-auth-choice-button"
                  onClick={() => {
                    setError(null);
                    setRegisterWithEmail(true);
                  }}
                  disabled={busy !== null}
                >
                  <IonIcon icon={mailOutline} aria-hidden="true" />
                  <span>S’inscrire avec une adresse e-mail</span>
                </button>
                {error && (
                  <p className="sq-auth-error" role="alert">
                    {error}
                  </p>
                )}
              </div>
            )}

            {isRegister && googleAvailable && registerWithEmail && (
              <button
                type="button"
                className="sq-auth-back"
                onClick={() => {
                  if (submitting.current) return;
                  setError(null);
                  setTouched({});
                  setRegisterWithEmail(false);
                }}
              >
                <IonIcon icon={chevronBackOutline} aria-hidden="true" />
                Autres options d’inscription
              </button>
            )}

            {!showRegisterChoice && (
              <form
                className="sq-auth-form"
                key={mode}
                onSubmit={handleSubmit}
                noValidate
              >
                {isRegister && (
                  <label className="sq-auth-field" htmlFor="auth-username">
                    <span id="auth-username-label">Pseudo</span>
                    <input
                      id="auth-username"
                      {...fieldProps("username")}
                      name="username"
                      autoComplete="username"
                      value={values.username}
                      onChange={update("username")}
                      maxLength={40}
                      required
                    />
                    {fieldMessage("username")}
                  </label>
                )}

                <label className="sq-auth-field" htmlFor="auth-email">
                  <span id="auth-email-label">E-mail</span>
                  <input
                    id="auth-email"
                    {...fieldProps("email")}
                    type="email"
                    name="email"
                    inputMode="email"
                    autoComplete={isRegister ? "email" : "username"}
                    autoCapitalize="none"
                    value={values.email}
                    onChange={update("email")}
                    maxLength={254}
                    required
                  />
                  {fieldMessage("email")}
                </label>

                <div className="sq-auth-field">
                  <label
                    id="auth-password-label"
                    htmlFor={
                      isRegister ? "register-password" : "login-password"
                    }
                  >
                    Mot de passe
                  </label>
                  <div className="sq-auth-password">
                    <input
                      {...fieldProps("password")}
                      key={isRegister ? "reg-pwd" : "login-pwd"}
                      id={isRegister ? "register-password" : "login-password"}
                      type={showPassword ? "text" : "password"}
                      name={isRegister ? "new-password" : "password"}
                      aria-describedby={
                        [
                          fieldError("password") ? "auth-password-error" : "",
                          isRegister && values.password.length === 0
                            ? "auth-password-hint"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      autoComplete={
                        isRegister ? "new-password" : "current-password"
                      }
                      value={values.password}
                      onChange={update("password")}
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
                  {fieldMessage("password")}
                  {!isRegister && (
                    <button
                      type="button"
                      className="sq-auth-forgot"
                      onClick={() => {
                        if (submitting.current) return;
                        setError(null);
                        setNotice(null);
                        setRecovery("forgot");
                      }}
                    >
                      Mot de passe oublié ?
                    </button>
                  )}
                  {isRegister && (
                    <PasswordStrength
                      password={values.password}
                      hintId="auth-password-hint"
                    />
                  )}
                </div>

                {isRegister && (
                  <label className="sq-auth-field" htmlFor="auth-confirm">
                    <span id="auth-confirm-label">
                      Confirmer le mot de passe
                    </span>
                    <input
                      id="auth-confirm"
                      {...fieldProps("confirm")}
                      type={showPassword ? "text" : "password"}
                      name="confirm"
                      autoComplete="new-password"
                      value={values.confirm}
                      onChange={update("confirm")}
                      maxLength={128}
                      required
                    />
                    {fieldMessage("confirm")}
                  </label>
                )}

                {error && (
                  <p className="sq-auth-error" role="alert">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  className="sq-auth-submit sq-morph-button"
                  disabled={busy !== null}
                  aria-busy={busy === "form"}
                  aria-label={
                    busy === "form"
                      ? isRegister
                        ? "Création du compte en cours"
                        : "Connexion en cours"
                      : undefined
                  }
                  data-busy={busy === "form"}
                >
                  <span className="sq-morph-face">
                    {busy === "form" ? (
                      <IonSpinner name="crescent" aria-label="Chargement" />
                    ) : isRegister ? (
                      "Créer mon compte"
                    ) : (
                      "Se connecter"
                    )}
                  </span>
                </button>
              </form>
            )}

            {googleAvailable && !isRegister && (
              <>
                <div className="sq-auth-divider" aria-hidden="true">
                  <span>ou</span>
                </div>
                <div className="sq-auth-alt">
                  <button
                    type="button"
                    className="sq-auth-google"
                    onClick={handleGoogle}
                    disabled={busy !== null}
                    aria-label="Continuer avec Google"
                    title="Continuer avec Google"
                  >
                    {busy === "google" ? (
                      <IonSpinner name="crescent" aria-label="Chargement" />
                    ) : (
                      <GoogleLogo />
                    )}
                  </button>
                </div>
              </>
            )}
          </section>
          <LegalConsent />
        </main>
      </IonContent>
    </IonPage>
  );
};

export default AuthPage;
