/**
 * Phrase « en train d'écrire » des joueurs donnés, dans l'ordre où ils ont commencé : un
 * pseudo inconnu (membre pas encore chargé) devient « Un membre ». Null sans personne.
 */
export function typingText(names: readonly (string | null)[]): string | null {
  if (names.length === 0) return null;

  if (names.length === 1) return `${names[0] ?? "Un membre"} écrit…`;

  const [first, second] = names;
  if (names.length === 2 && first !== null && second !== null) {
    return `${first} et ${second} écrivent…`;
  }

  return "Plusieurs membres écrivent…";
}
