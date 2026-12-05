export interface AbbreviatedTextProps {
  /** Forme affichée, abrégée : « 31 pts ». */
  short: string;
  /** Forme lue par les lecteurs d'écran, en toutes lettres : « 31 points de progression ». */
  long: string;
}

/**
 * Texte compact d'un affichage non interactif (pastille, jauge, ligne d'un membre) :
 * l'abréviation à l'écran, la forme complète pour les lecteurs d'écran, qui
 * épelleraient « pts ». Jamais comme texte d'un bouton ou d'un lien : leur nom
 * accessible doit reprendre le texte visible (WCAG 2.5.3).
 */
export default function AbbreviatedText({ short, long }: AbbreviatedTextProps) {
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className="sq-visually-hidden">{long}</span>
    </>
  );
}
