import { MIN_PASSWORD_LENGTH, evaluatePassword } from "./authForm";

/**
 * Force d'un nouveau mot de passe (inscription et réinitialisation) : règle rappelée tant
 * que le champ est vide (`hintId`, à citer dans son `aria-describedby`), puis critères.
 */
export const PasswordStrength: React.FC<{
  password: string;
  hintId: string;
}> = ({ password, hintId }) => {
  if (password.length === 0) {
    return (
      <small id={hintId}>
        Au moins {MIN_PASSWORD_LENGTH} caractères avec majuscule, minuscule,
        chiffre et symbole.
      </small>
    );
  }
  const passwordEval = evaluatePassword(password);
  return (
    <div className="sq-password-strength-container" aria-live="polite">
      <div className="sq-password-meter-header">
        <span className="sq-password-meter-title">
          Norme de sécurité (CNIL / ANSSI)
        </span>
        <span
          className={`sq-password-meter-badge sq-strength-${passwordEval.colorClass}`}
        >
          {passwordEval.label}
        </span>
      </div>
      <div
        className="sq-password-meter-track"
        role="progressbar"
        aria-valuenow={passwordEval.score}
        aria-valuemin={0}
        aria-valuemax={passwordEval.maxScore}
        aria-label="Force du mot de passe"
      >
        <div
          className={`sq-password-meter-fill sq-strength-${passwordEval.colorClass}`}
          style={{
            width: `${(passwordEval.score / passwordEval.maxScore) * 100}%`,
          }}
        />
      </div>
      <ul className="sq-password-checklist">
        {passwordEval.criteria.map((c) => (
          <li
            key={c.id}
            className={`sq-password-check-item ${c.met ? "met" : "unmet"}`}
          >
            <span className="sq-password-check-icon" aria-hidden="true">
              {c.met ? "✓" : "○"}
            </span>
            <span>{c.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
