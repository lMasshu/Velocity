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
import { checkmarkCircle } from "ionicons/icons";
import { lazy, Suspense } from "react";
import StravaSettingsSection from "../components/StravaSettingsSection";
import PushSettingsSection from "../components/PushSettingsSection";
import { useAuth } from "../auth/authContext";
import { ColorPalette, useThemeMode } from "../hooks/useThemeMode";
import { useWatchLink } from "../hooks/useWatchLink";
import "./Settings.css";

// Sections chargées à l'ouverture des Paramètres : elles sortent du bundle principal
// (budget de 500 000 octets, cf. vite.config.ts) ; la page Ionic reste montée.
const AccountSection = lazy(() => import("../components/AccountSection"));
const AccountVisibilitySection = lazy(
  () => import("../components/AccountVisibilitySection"),
);
const BlockedPlayersSection = lazy(
  () => import("../components/BlockedPlayersSection"),
);
const CoachSettingsSection = lazy(
  () => import("../components/CoachSettingsSection"),
);
const WatchLinkSection = lazy(() => import("../components/WatchLinkSection"));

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
    colors: ["#aff33e", "#0f172a", "#fbfcf8"],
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

const Settings: React.FC = () => {
  const {
    palette,
    setPalette,
    resolvedTheme,
    setTheme,
    mapTheme,
    setMapTheme,
  } = useThemeMode();
  const watch = useWatchLink();
  const { player, logout, refreshPlayer } = useAuth();

  return (
    <>
      <IonHeader className="top-bar" translucent>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/accueil" text="" aria-label="Retour" />
          </IonButtons>
          <IonTitle>Paramètres</IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent fullscreen className="settings-page-content">
        <main className="settings-container">
          <header className="settings-intro">
            <span className="settings-eyebrow">Personnalisation</span>
            <h1>Paramètres</h1>
            <p>Adaptez Velocity à votre pratique sportive.</p>
          </header>

          <Suspense fallback={sectionFallback}>
            {/* La déconnexion efface la session : l'appli affiche alors la page de connexion. */}
            <AccountSection player={player} onLogout={logout} />
          </Suspense>

          {/* Regroupé pour ne pas noyer le compte et le thème parmi huit sections. */}
          <details className="settings-group">
            <summary>
              <span className="settings-group-label">
                <strong>Confidentialité</strong>
                <small>Visibilité du compte et joueurs bloqués</small>
              </span>
              <span className="settings-group-arrow" aria-hidden="true" />
            </summary>
            <Suspense fallback={sectionFallback}>
              {/* Compte public ou privé : ce que les autres joueurs voient du profil */}
              <AccountVisibilitySection
                key={`visibilite-${player?.id ?? "anonyme"}`}
                player={player}
                onChanged={refreshPlayer}
              />

              {/* Comptes bloqués : la liste et le bouton « Débloquer » */}
              <BlockedPlayersSection
                key={`bloques-${player?.id ?? "anonyme"}`}
              />
            </Suspense>
          </details>

          {/* Configuration du Coach IA */}
          <Suspense fallback={sectionFallback}>
            <CoachSettingsSection />
          </Suspense>

          <details className="settings-group">
            <summary>
              <span className="settings-group-label">
                <strong>Applications et services</strong>
                <small>Strava, notifications et montre connectée</small>
              </span>
              <span className="settings-group-arrow" aria-hidden="true" />
            </summary>
            <StravaSettingsSection />
            {player && (
              <PushSettingsSection key={player.id} playerId={player.id} />
            )}
            <Suspense fallback={sectionFallback}>
              <WatchLinkSection
                status={watch.status}
                isBusy={watch.isBusy}
                error={watch.error}
                onLink={() => void watch.link()}
                onOpenSettings={() => void watch.openSettings()}
              />
            </Suspense>
          </details>

          <section aria-labelledby="palette-heading">
            <div className="settings-section-heading">
              <h2 id="palette-heading">Thème de l’interface</h2>
            </div>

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

            <div
              className="settings-palette-grid"
              role="radiogroup"
              aria-label="Palette de couleurs"
            >
              {PALETTES.map((option) => {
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
                    <span
                      className="settings-palette-preview"
                      aria-hidden="true"
                    >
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
        </main>
      </IonContent>
    </>
  );
};

export default Settings;
