import { IonIcon } from "@ionic/react";
import "./FriendsSectionHeading.css";

interface FriendsSectionHeadingProps {
  /** Identifiant du titre, référencé par l'`aria-labelledby` de la section. */
  id: string;
  icon: string;
  title: string;
  subtitle: string;
}

/** En-tête d'une section de la page Amis : pastille d'icône, titre et sous-titre. */
const FriendsSectionHeading: React.FC<FriendsSectionHeadingProps> = ({
  id,
  icon,
  title,
  subtitle,
}) => (
  <div className="friends-section-head">
    <span className="friends-section-icon" aria-hidden="true">
      <IonIcon icon={icon} />
    </span>
    <div className="friends-section-titles">
      <h2 id={id} className="friends-section-title">
        {title}
      </h2>
      <p className="friends-section-subtitle">{subtitle}</p>
    </div>
  </div>
);

export default FriendsSectionHeading;
