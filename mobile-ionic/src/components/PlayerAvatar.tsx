import { useState } from "react";
import { apiClient } from "../services/apiClient";
import "./PlayerAvatar.css";

export interface PlayerAvatarProps {
  username: string;
  /** Chemin renvoyé par l'API ; absent ou `null` = initiale du pseudo. */
  avatarUrl?: string | null;
  /** Classe du cercle existant (taille, couleurs) : la photo le remplit. */
  className?: string;
}

/**
 * Photo de profil d'un joueur, ou l'initiale de son pseudo s'il n'en a pas
 * (ou si l'image ne se charge pas). Décorative : le pseudo est affiché à côté.
 */
const PlayerAvatar: React.FC<PlayerAvatarProps> = ({
  username,
  avatarUrl,
  className = "",
}) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPhoto = Boolean(avatarUrl) && failedUrl !== avatarUrl;

  return (
    <span
      className={`sq-player-avatar ${className}`}
      aria-hidden="true"
      data-has-photo={showPhoto ? "true" : undefined}
    >
      {showPhoto ? (
        <img
          className="sq-player-avatar-img"
          src={apiClient.resolveUrl(avatarUrl!)}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(avatarUrl!)}
        />
      ) : (
        username.charAt(0).toUpperCase() || "?"
      )}
    </span>
  );
};

export default PlayerAvatar;
