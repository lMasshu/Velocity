export interface AbbreviatedTextProps {
  /** Forme affichée, abrégée : « 31 pts ». */
  short: string;
  /** Forme lue par les lecteurs d'écran, en toutes lettres : « 31 points de progression ». */
  long: string;
}

/**
 * Texte compact d'un affichage non interactif (pastille, jauge, ligne d'un membre) :
 * l'abréviation à l'écran, la forme complète pour les lecteurs d'écran, qui
 * épelleraient « pts ». La forme courte ne forme jamais le nom accessible d'un
 * bouton ou d'un lien (WCAG 2.5.3). Dans un lien ou un bouton nommé par
 * `aria-label`, elle reste permise si la forme longue lui est associée par
 * `aria-describedby`, vers l'élément qui contient ce texte (identifiant tiré de
 * `useId`) : l'`aria-label` remplace tout le contenu, et seule cette description
 * fait lire la forme longue.
 */
export default function AbbreviatedText({ short, long }: AbbreviatedTextProps) {
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className="sq-visually-hidden">{long}</span>
    </>
  );
}
