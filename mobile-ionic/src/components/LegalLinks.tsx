import "./LegalLinks.css";

/** Liste complète des documents légaux (Paramètres › Confidentialité). */
export default function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="Informations légales">
      <a href="/privacypolicy.html">Politique de confidentialité</a>
      <a href="/legal.html#conditions">Conditions d’utilisation</a>
      <a href="/legal.html#mentions">Mentions légales</a>
      <a href="/legal.html#traceurs">Cookies et traceurs</a>
      <a href="/privacypolicy.html#droits">Droits sur mes données</a>
    </nav>
  );
}

/** Mention d'acceptation sobre sous les formulaires de connexion et d'inscription. */
export function LegalConsent() {
  return (
    <p className="legal-consent">
      En continuant, vous acceptez nos{" "}
      <a href="/legal.html#conditions">conditions d’utilisation</a> et notre{" "}
      <a href="/privacypolicy.html">politique de confidentialité</a>.
    </p>
  );
}
