import { IonIcon } from "@ionic/react";

export interface DuelPanelTitleProps {
  /** Identifiant du titre, référencé par l'`aria-labelledby` du bloc. */
  id: string;
  icon: string;
  title: string;
}

/**
 * En-tête d'un bloc du détail d'un duel : une pastille d'icône et un titre, pour repérer
 * d'un coup d'œil de quoi parle chaque zone (situation, à faire, score, calendrier…).
 */
export default function DuelPanelTitle({
  id,
  icon,
  title,
}: DuelPanelTitleProps) {
  return (
    <div className="sq-duel-panel-head">
      <span className="sq-duel-panel-icon" aria-hidden="true">
        <IonIcon icon={icon} />
      </span>
      <h4 id={id} className="sq-duel-panel-title">
        {title}
      </h4>
    </div>
  );
}
