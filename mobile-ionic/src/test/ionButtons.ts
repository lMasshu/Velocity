/**
 * Libellés des boutons Ionic, lisibles avant comme après leur hydratation.
 *
 * À son chargement, ion-button (comme ion-back-button) retire `aria-label` de son élément
 * hôte et le recopie sur son bouton natif (`part="native"`), dans son shadow DOM, que
 * Testing Library ne lit pas. L'hydratation part d'un requestAnimationFrame : une requête
 * `getByLabelText` lancée après un `await` trouve le bouton ou échoue selon la charge de la
 * machine. Ces aides lisent donc le libellé aux deux endroits, en commençant par l'hôte,
 * que React met à jour quand le libellé change.
 */

const IONIC_BUTTONS = "ion-button, ion-back-button";

/** Libellé accessible d'un bouton Ionic, sur son hôte ou sur son bouton natif. */
export function ionButtonLabel(button: Element): string | null {
  return (
    button.getAttribute("aria-label") ??
    button.shadowRoot
      ?.querySelector('[part="native"]')
      ?.getAttribute("aria-label") ??
    null
  );
}

/** Les boutons Ionic de `container` dont le libellé correspond. */
export function queryAllIonButtonsByLabel(
  label: string | RegExp,
  container: ParentNode = document.body,
): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(IONIC_BUTTONS),
  ).filter((button) => {
    const current = ionButtonLabel(button);
    if (current === null) return false;
    return typeof label === "string" ? current === label : label.test(current);
  });
}

/** Le seul bouton Ionic dont le libellé correspond : échoue s'il n'y en a aucun ou plusieurs. */
export function getIonButtonByLabel(
  label: string | RegExp,
  container: ParentNode = document.body,
): HTMLElement {
  const matches = queryAllIonButtonsByLabel(label, container);
  if (matches.length !== 1) {
    throw new Error(
      `Un seul bouton Ionic libellé ${String(label)} attendu, ${matches.length} trouvé(s).`,
    );
  }
  return matches[0];
}
