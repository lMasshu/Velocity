import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToggle,
  IonToolbar,
} from "@ionic/react";
import {
  checkmarkCircle,
  chevronForward,
  linkOutline,
  logOutOutline,
  notificationsOutline,
  personOutline,
  shieldCheckmarkOutline,
  sunnyOutline,
} from "ionicons/icons";
import { lazy, Suspense } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { coachOutline } from "../../components/customIcons";
import LegalLinks from "../../components/LegalLinks";
import StravaSettingsSection from "./StravaSettingsSection";
import PushSettingsSection from "./PushSettingsSection";
import { useAuth } from "../../auth/authContext";
import { ColorPalette, useThemeMode } from "../../hooks/useThemeMode";
import { useWatchLink } from "../../hooks/useWatchLink";
import { isAndroidPush } from "../../services/androidPush";
import "./Settings.css";
import PlayerAvatar from "../../components/PlayerAvatar";
import ProfileBanner from "../../components/ProfileBanner";
import MapMarkerPreview from "./MapMarkerPreview";
import {
  findMapMarker,
  isKnownMarkerReward,
  markerForReward,
  type MapMarkerId,
} from "../../services/mapMarkers";
import RewardPicker, { type RewardPickerTexts } from "./RewardPicker";
import {
  useRewardCollection,
  type RewardCollectionLoad,
} from "./useRewardCollection";
import {
  LIME_FROST_SURFACES,
  REGIONAL_PALETTES,
} from "../../services/regionalPalettes";
import { REWARDS_PATH } from "../../services/rewardPaths";

// Sections chargées à l'ouverture des Paramètres : elles sortent du bundle principal
// (budget de 500 000 octets, cf. vite.config.ts) ; la page Ionic reste montée.
const AccountSection = lazy(() => import("../../components/AccountSection"));
const AccountVisibilitySection = lazy(
  () => import("./AccountVisibilitySection"),
);
const BlockedPlayersSection = lazy(() => import("./BlockedPlayersSection"));
const TrackPrivacySection = lazy(() => import("./TrackPrivacySection"));
const ReadReceiptsSection = lazy(() => import("./ReadReceiptsSection"));
const CoachSettingsSection = lazy(() => import("./CoachSettingsSection"));
const WatchLinkSection = lazy(() => import("./WatchLinkSection"));

const sectionFallback = (
  <p className="settings-section-loading" role="status">
    Chargement des paramètres…
  </p>
);

interface PaletteOption {
  id: ColorPalette;
  name: string;
  description: string;
  colors: [string, string, string];
}

const PALETTES: PaletteOption[] = [
  {
    id: "lime-frost",
    name: "Lime Frost",
    description: "Énergique, frais et sportif",
    colors: ["#aff33e", "#0f172a", "#e9eee4"],
  },
  {
    id: "violet-bloom",
    name: "Violet Bloom",
    description: "Vibrant, expressif et lumineux",
    colors: ["#7033ff", "#e2ebff", "#fdfdfd"],
  },
  {
    id: "scarlet-snow",
    name: "Scarlet Snow",
    description: "Franc, chaleureux et contrasté",
    colors: ["#e11d48", "#ffe4e8", "#fffafa"],
  },
];

const sections = [
  {
    id: "compte",
    title: "Compte",
    description: "Informations et connexion",
    icon: personOutline,
  },
  {
    id: "apparence",
    title: "Apparence",
    description: "Mode sombre, carte, couleurs, cadre, bannière et marqueur",
    icon: sunnyOutline,
  },
  {
    id: "confidentialite",
    title: "Confidentialité",
    description: "Visibilité, comptes bloqués et informations légales",
    icon: shieldCheckmarkOutline,
  },
  {
    id: "notifications",
    title: "Notifications",
    description: "Préférences de notifications push",
    icon: notificationsOutline,
  },
  {
    id: "applications",
    title: "Applications connectées",
    description: "Strava et montre connectée",
    icon: linkOutline,
  },
  {
    id: "coach",
    title: "Coach",
    description: "Activation et objectifs sportifs",
    icon: coachOutline,
  },
];

export default function Settings() {
  const { section } = useParams();
  const { pathname, search } = useLocation();
  const current = sections.find(({ id }) => id === section);
  const { logout } = useAuth();

  if (section && !current) return <Navigate to="/parametres" replace />;
  // Les URL de retour OAuth configurées sur les serveurs pointent encore vers le menu.
  const strava = new URLSearchParams(search).get("strava");
  if (
    pathname === "/parametres" &&
    (strava === "failed" || strava === "connected")
  ) {
    return <Navigate to={`/parametres/applications${search}`} replace />;
  }

  return (
    <>
      <IonHeader className="top-bar" translucent>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton
              defaultHref={current ? "/parametres" : "/accueil"}
              text=""
              aria-label="Retour"
            />
          </IonButtons>
          <IonTitle>
            <h1 className="settings-title">{current?.title ?? "Paramètres"}</h1>
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="settings-page-content">
        <main className="settings-container">
          {current ? (
            <Suspense fallback={sectionFallback}>
              <SettingsSection section={current.id} />
            </Suspense>
          ) : (
            <nav aria-label="Rubriques des paramètres">
              <ul className="settings-menu">
                {sections.map(({ id, title, description, icon }) => (
                  <li key={id}>
                    <Link
                      className="settings-menu-link"
                      to={`/parametres/${id}`}
                    >
                      <IonIcon
                        className="settings-menu-icon"
                        icon={icon}
                        aria-hidden="true"
                      />
                      <span>
                        <strong>{title}</strong>
                        <small>{description}</small>
                      </span>
                      <IonIcon icon={chevronForward} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="sq-button-secondary settings-logout"
                onClick={logout}
              >
                <IonIcon icon={logOutOutline} aria-hidden="true" />
                Se déconnecter
              </button>
            </nav>
          )}
        </main>
      </IonContent>
    </>
  );
}

function SettingsSection({ section }: { section: string }) {
  const { player, logout, refreshPlayer, passkeysAvailable, linkGoogle } =
    useAuth();

  switch (section) {
    case "compte":
      return (
        <AccountSection
          player={player}
          onLogout={logout}
          passkeysAvailable={passkeysAvailable}
          onLinkGoogle={linkGoogle}
        />
      );
    case "confidentialite":
      return (
        <div className="settings-section-stack" key={player?.id}>
          <AccountVisibilitySection player={player} onChanged={refreshPlayer} />
          <TrackPrivacySection player={player} onChanged={refreshPlayer} />
          <ReadReceiptsSection player={player} onChanged={refreshPlayer} />
          <BlockedPlayersSection />
          <section
            aria-labelledby="privacy-settings-heading"
            className="privacy-settings"
          >
            <h2 id="privacy-settings-heading">Mes données personnelles</h2>
            <Link to="/mes-donnees" className="privacy-settings-action">
              Gérer mes demandes sur mes données
            </Link>
            <LegalLinks />
          </section>
        </div>
      );
    case "notifications":
      if (!isAndroidPush()) {
        return (
          <>
            <div className="settings-section-heading">
              <p>
                Les réglages des notifications push sont disponibles dans
                l’application Android.
              </p>
            </div>
            <Link to="/notifications">Voir mes notifications</Link>
          </>
        );
      }
      return player ? (
        <PushSettingsSection key={player.id} playerId={player.id} />
      ) : null;
    case "applications":
      return <ConnectedApps />;
    case "coach":
      return <CoachSettingsSection />;
    case "apparence":
      return <AppearanceSettings />;
    default:
      return null;
  }
}

function ConnectedApps() {
  const watch = useWatchLink();
  return (
    <div className="settings-section-stack">
      <StravaSettingsSection />
      <Suspense fallback={sectionFallback}>
        <WatchLinkSection
          status={watch.status}
          isBusy={watch.isBusy}
          error={watch.error}
          onLink={() => void watch.link()}
          onOpenSettings={() => void watch.openSettings()}
        />
      </Suspense>
    </div>
  );
}

/** Palettes régionales débloquées, plus celle en place si le catalogue n'est pas encore lu. */
function regionalPaletteOptions(
  load: RewardCollectionLoad,
  current: ColorPalette,
): PaletteOption[] {
  const unlocked = new Set(
    load.state === "ready"
      ? load.value.rewards
          .filter(({ slot, unlocked }) => slot === "palette" && unlocked)
          .map(({ id }) => id)
      : [],
  );
  return REGIONAL_PALETTES.filter(
    ({ id, rewardId }) =>
      unlocked.has(rewardId) || (load.state !== "ready" && id === current),
  ).map(({ id, name, region, primary }): PaletteOption => ({
    id,
    name,
    description: region,
    colors: [primary, ...LIME_FROST_SURFACES],
  }));
}

function AppearanceSettings() {
  const {
    palette,
    setPalette,
    resolvedTheme,
    setTheme,
    mapTheme,
    setMapTheme,
    mapMarker,
    setMapMarker,
  } = useThemeMode();
  const rewards = useRewardCollection();
  const paletteOptions = [
    ...PALETTES,
    ...regionalPaletteOptions(rewards.load, palette),
  ];

  return (
    <>
      <section aria-labelledby="display-heading">
        <div className="settings-section-heading">
          <h2 id="display-heading">Affichage</h2>
        </div>

        <div className="settings-appearance-row">
          <label className="settings-map-theme">
            <span>Thème de la carte</span>
            <select
              value={mapTheme}
              onChange={({ currentTarget: { value } }) =>
                setMapTheme(
                  value === "light" || value === "dark" ? value : "app",
                )
              }
            >
              <option value="app">Suivre l’application</option>
              <option value="light">Clair</option>
              <option value="dark">Sombre</option>
            </select>
          </label>

          <IonToggle
            className="settings-theme-toggle"
            justify="space-between"
            checked={resolvedTheme === "dark"}
            onIonChange={(event) =>
              setTheme(event.detail.checked ? "dark" : "light")
            }
          >
            Mode sombre
          </IonToggle>
        </div>
      </section>

      <section
        aria-labelledby="palette-heading"
        className="settings-theme-section"
      >
        <div className="settings-section-heading">
          <h2 id="palette-heading">Thème</h2>
        </div>

        <div
          className="settings-palette-grid"
          role="radiogroup"
          aria-label="Palette de couleurs"
        >
          {paletteOptions.map((option) => {
            const isSelected = palette === option.id;

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={`settings-palette-card ${isSelected ? "is-selected" : ""}`}
                onClick={() => setPalette(option.id)}
              >
                <span className="settings-palette-preview" aria-hidden="true">
                  {option.colors.map((color) => (
                    <span key={color} style={{ backgroundColor: color }} />
                  ))}
                </span>
                <span className="settings-palette-copy">
                  <strong>{option.name}</strong>
                  <small>{option.description}</small>
                </span>
                <IonIcon
                  className="settings-palette-check"
                  icon={checkmarkCircle}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </section>
      <AppearanceRewards
        collection={rewards}
        mapMarker={mapMarker}
        onChooseMapMarker={setMapMarker}
      />
    </>
  );
}

const FRAME_TEXTS: RewardPickerTexts = {
  title: "Cadre d’avatar",
  noneName: "Aucun",
  noneDescription: "Avatar sans cadre",
  loading: "Chargement des cadres…",
  error: "Les cadres sont indisponibles pour le moment.",
  empty: "Aucun cadre débloqué pour l’instant.",
};

const BANNER_TEXTS: RewardPickerTexts = {
  title: "Bannière de profil",
  noneName: "Aucune",
  noneDescription: "Profil sans bannière",
  loading: "Chargement des bannières…",
  error: "Les bannières sont indisponibles pour le moment.",
  empty: "Aucune bannière débloquée pour l’instant.",
};

/** Catalogue sans les marqueurs que cette version ne sait pas dessiner. */
function withKnownMarkers(load: RewardCollectionLoad): RewardCollectionLoad {
  if (load.state !== "ready") return load;
  return {
    ...load,
    value: {
      ...load.value,
      rewards: load.value.rewards.filter(
        ({ slot, id }) => slot !== "marker" || isKnownMarkerReward(id),
      ),
    },
  };
}

const MARKER_TEXTS: RewardPickerTexts = {
  title: "Marqueur de la carte",
  noneName: "Par défaut",
  noneDescription: "Pastille blanche, flèche avec le cap du téléphone",
  loading: "Chargement des marqueurs…",
  error: "Les marqueurs sont indisponibles pour le moment.",
  empty: "Aucun marqueur débloqué pour l’instant.",
};

/**
 * Récompenses équipables (#168) : le catalogue chargé une fois pour toute l'apparence. Le
 * marqueur de carte reste sur l'appareil, comme la palette : il ne passe pas par l'API.
 */
function AppearanceRewards({
  collection: { load, saving, equip },
  mapMarker,
  onChooseMapMarker,
}: {
  collection: ReturnType<typeof useRewardCollection>;
  mapMarker: MapMarkerId;
  onChooseMapMarker: (marker: MapMarkerId) => void;
}) {
  const { player } = useAuth();

  return (
    <>
      <RewardPicker
        slot="frame"
        load={load}
        saving={saving}
        onChoose={(id) => void equip("frame", id)}
        texts={FRAME_TEXTS}
        renderPreview={(reward) => (
          <PlayerAvatar
            username={player?.username ?? "?"}
            avatarUrl={player?.avatarUrl}
            frame={reward?.id}
            className="reward-picker-avatar"
          />
        )}
      />
      <RewardPicker
        slot="banner"
        load={load}
        saving={saving}
        onChoose={(id) => void equip("banner", id)}
        texts={BANNER_TEXTS}
        renderPreview={(reward) =>
          reward ? (
            <ProfileBanner
              banner={{ id: reward.id, imageUrl: reward.imageUrl ?? null }}
              className="reward-picker-banner"
            />
          ) : (
            <span className="reward-picker-banner-none" aria-hidden="true" />
          )
        }
      />
      <RewardPicker
        slot="marker"
        load={withKnownMarkers(load)}
        saving={false}
        selectedId={findMapMarker(mapMarker)?.rewardId ?? null}
        onChoose={(id) => onChooseMapMarker(markerForReward(id).id)}
        texts={MARKER_TEXTS}
        renderPreview={(reward) => (
          <MapMarkerPreview marker={markerForReward(reward?.id ?? null)} />
        )}
      />
      <Link to={REWARDS_PATH} className="reward-picker-showcase">
        <span>
          <strong>Toutes les récompenses</strong>
          <small>
            Cadres, bannières et marqueurs se débloquent avec le niveau et les
            défis collectifs.
          </small>
        </span>
        <IonIcon icon={chevronForward} aria-hidden="true" />
      </Link>
    </>
  );
}
