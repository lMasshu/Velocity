import { useEffect, useState } from "react";
import { apiClient } from "../../services/apiClient";
import "./TeamAvatar.css";

export interface TeamAvatarProps {
  teamId: string;
  username: string;
  /** Chemin versionné renvoyé par l'API ; `null` affiche l'initiale. */
  avatarUrl: string | null;
  className?: string;
}

/** Photo d'équipe chargée avec le jeton Bearer, ou initiale si absente/illisible. */
export default function TeamAvatar({
  teamId,
  username,
  avatarUrl,
  className = "",
}: TeamAvatarProps) {
  const [download, setDownload] = useState<{ url: string; src: string }>();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const source = download?.url === avatarUrl ? download.src : null;

  useEffect(() => {
    if (!avatarUrl) {
      setDownload(undefined);
      setFailedUrl(null);
      return;
    }

    const controller = new AbortController();
    let objectUrl: string | undefined;
    void apiClient.fetchTeamAvatar(teamId, avatarUrl, controller.signal).then(
      (image) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(image);
        setDownload({ url: avatarUrl, src: objectUrl });
        setFailedUrl(null);
      },
      () => {
        if (!controller.signal.aborted) setFailedUrl(avatarUrl);
      },
    );

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [teamId, avatarUrl]);

  const showPhoto = Boolean(source) && failedUrl !== avatarUrl;

  return (
    <span
      className={`sq-team-avatar ${className}`.trim()}
      aria-hidden="true"
      data-has-photo={showPhoto ? "true" : undefined}
    >
      {showPhoto ? (
        <img
          className="sq-team-avatar-image"
          src={source!}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(avatarUrl)}
        />
      ) : (
        username.charAt(0).toUpperCase() || "?"
      )}
    </span>
  );
}
