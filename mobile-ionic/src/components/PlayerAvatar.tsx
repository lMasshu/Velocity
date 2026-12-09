import { createElement, useEffect, useState } from "react";
import { apiClient } from "../services/apiClient";
import { avatarFrame } from "../services/avatarFrames";
import "./PlayerAvatar.css";

export interface PlayerAvatarProps {
  username: string;
  /** Chemin renvoyé par l'API ; absent ou `null` = initiale du pseudo. */
  avatarUrl?: string | null;
  /** Classe du cercle existant (taille, couleurs) : la photo le remplit. */
  className?: string;
  /**
   * Cadre équipé (`equippedFrame` de l'API) ; absent, `null` ou inconnu : aucun. Il remplace
   * l'anneau de la classe et en garde la place (`--sq-framed-ring-gap`, 0 sans anneau) : la
   * photo garde sa taille et le cadre en recouvre le bord.
   */
  frame?: string | null;
}

/**
 * Photo de profil d'un joueur, ou l'initiale de son pseudo s'il n'en a pas
 * (ou si l'image ne se charge pas). Décorative : le pseudo est affiché à côté.
 */
const PlayerAvatar: React.FC<PlayerAvatarProps> = ({
  username,
  avatarUrl,
  className = "",
  frame,
}) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [download, setDownload] = useState<{ url: string; src: string }>();
  const url = avatarUrl ? apiClient.resolveUrl(avatarUrl) : null;
  const needsDownload =
    window.location.protocol === "https:" &&
    Boolean(url?.startsWith("http://"));
  const src = needsDownload
    ? download?.url === url
      ? download?.src
      : undefined
    : url;
  const showPhoto = Boolean(src) && failedUrl !== src;
  const drawnFrame = avatarFrame(frame);

  useEffect(() => {
    if (!needsDownload || !url) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const image = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(image);
        setDownload({ url, src: objectUrl });
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [needsDownload, url]);

  const face = showPhoto ? (
    <img
      className="sq-player-avatar-img"
      src={src!}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedUrl(src!)}
    />
  ) : (
    username.charAt(0).toUpperCase() || "?"
  );

  if (!drawnFrame) {
    return (
      <span
        className={`sq-player-avatar ${className}`}
        aria-hidden="true"
        data-has-photo={showPhoto ? "true" : undefined}
      >
        {face}
      </span>
    );
  }

  const { extent, elements } = drawnFrame;
  return (
    <span
      className={`sq-player-avatar ${className}`}
      aria-hidden="true"
      data-has-photo={showPhoto ? "true" : undefined}
      data-frame={frame}
    >
      <span className="sq-player-avatar-face">{face}</span>
      <svg
        // Tous les cadres sont dorés, quelle que soit leur rareté : teinte du légendaire.
        className="sq-player-avatar-frame sq-trophy-legendary"
        viewBox={`${50 - extent} ${50 - extent} ${2 * extent} ${2 * extent}`}
        fill="none"
        stroke="currentColor"
        strokeLinejoin="miter"
        strokeMiterlimit={10}
      >
        {elements.map(({ tag, attrs }, index) =>
          createElement(tag, { key: index, ...attrs }),
        )}
      </svg>
    </span>
  );
};

export default PlayerAvatar;
