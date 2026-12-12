/**
 * Copie un texte dans le presse-papiers : l’API Clipboard si le navigateur l’accorde, sinon
 * une zone de texte hors écran et `execCommand("copy")`, encore seul recours de certaines
 * WebView. Renvoie `false` si aucune des deux n’a réussi.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission refusée ou page hors contexte sécurisé : on tente l’ancienne méthode.
  }
  return copyWithSelection(text);
}

function copyWithSelection(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.insetInlineStart = "-9999px";
  field.style.opacity = "0";
  const focused =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  document.body.append(field);
  try {
    field.select();
    return typeof document.execCommand === "function"
      ? document.execCommand("copy")
      : false;
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}
