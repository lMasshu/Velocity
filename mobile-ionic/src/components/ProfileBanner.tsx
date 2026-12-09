import { useId, useState } from "react";
import { apiClient, type ProfileBannerDto } from "../services/apiClient";
import { FRANCE_BANNER_ID } from "../services/profileBanners";
import "./ProfileBanner.css";

/**
 * Bannière de profil (#168), décorative : la France dessinée, ou l'image d'un événement de
 * l'administration. Sans image, ou si elle ne se charge plus, un visuel neutre aux couleurs
 * des événements la remplace.
 */
export default function ProfileBanner({
  banner,
  className = "",
}: {
  banner: Pick<ProfileBannerDto, "id" | "imageUrl">;
  className?: string;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  const imageUrl = banner.imageUrl
    ? apiClient.resolveUrl(banner.imageUrl)
    : undefined;
  const showImage = imageUrl !== undefined && failedImage !== imageUrl;
  const isFrance = banner.id === FRANCE_BANNER_ID;

  return (
    <div
      className={`sq-profile-banner ${isFrance ? "is-france" : "is-event"} ${className}`}
      aria-hidden="true"
    >
      {isFrance ? (
        <FranceArt />
      ) : showImage ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedImage(imageUrl)}
        />
      ) : (
        <NeutralArt />
      )}
    </div>
  );
}

/** Trois trajectoires tricolores qui convergent vers un hexagone : la France, sans drapeau. */
function FranceArt() {
  const gradient = useId();
  return (
    <svg viewBox="0 0 390 120" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0c1d4a" />
          <stop offset="1" stopColor="#1d3f94" />
        </linearGradient>
      </defs>
      <rect width="390" height="120" fill={`url(#${gradient})`} />
      <g fill="none" stroke="#ffffff" strokeOpacity="0.1">
        <ellipse cx="300" cy="62" rx="52" ry="38" />
        <ellipse cx="300" cy="62" rx="84" ry="60" />
        <ellipse cx="300" cy="62" rx="118" ry="84" />
        <ellipse cx="300" cy="62" rx="156" ry="110" />
      </g>
      <g fill="none" strokeWidth="3.5" strokeLinecap="round">
        <path d="M-10 26 C80 16 170 64 272 50" stroke="#8fb0ff" />
        <path d="M-10 62 C90 58 180 62 272 60" stroke="#ffffff" />
        <path d="M-10 100 C80 108 170 64 272 70" stroke="#ef4135" />
      </g>
      <polygon
        points="300,28 329.4,45 329.4,79 300,96 270.6,79 270.6,45"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.55"
        strokeWidth="2"
      />
      <circle cx="300" cy="62" r="5" fill="#ffffff" />
    </svg>
  );
}

function NeutralArt() {
  return (
    <svg viewBox="0 0 390 120" preserveAspectRatio="xMidYMid slice">
      <circle cx="330" cy="30" r="90" fill="#ffffff" fillOpacity="0.08" />
      <circle cx="330" cy="30" r="52" fill="#ffffff" fillOpacity="0.1" />
      <path
        d="M-10 96 C90 80 200 104 400 70"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.35"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
