import { useEffect, useRef, useState } from "react";
import {
  compassOutline,
  fitnessOutline,
  footstepsOutline,
  shieldOutline,
  trophyOutline,
} from "ionicons/icons";
import RpgBadgeCard from "../../components/RpgBadgeCard";
import { selectedTrophyId } from "../../components/TrophyMedal";
import {
  apiClient,
  type AchievementCollection,
  type AchievementDto,
} from "../../services/apiClient";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import { formatProgressPoints } from "../../services/progressPoints";
import { useToasts } from "../../hooks/useToasts";
import "../../components/AchievementsPanel.css";

// Les autres trophées affichent la description du catalogue de l'API, comme le profil public.
const trophyDescriptions: Record<string, string> = {
  "first-activity": "Ta première activité enregistrée dans Velocity.",
};

const trophyIcons: Record<string, string> = {
  "first-activity": footstepsOutline,
  "first-quest": compassOutline,
  "first-raid-hit": shieldOutline,
};

const kilometers = (meters: number) =>
  `${formatMetricNumber(meters / 1000, { maximumFractionDigits: 3 })} km`;

const familyTitles: Record<string, string> = {
  "run-distance": "Cap sur la distance",
};

const sports = [
  ["", "Toutes disciplines"],
  ["run", "Course à pied"],
  ["walk", "Marche"],
  ["bike", "Vélo"],
  ["trail", "Trail"],
  ["mtb", "VTT"],
  ["hike", "Randonnée"],
  ["swim", "Natation"],
  ["cross-country-ski", "Ski de fond"],
];
const rarities = ["legendary", "epic", "rare", "uncommon", "common"];

function TrophyProgress({
  item,
  label,
}: {
  item: AchievementDto;
  label: string;
}) {
  return (
    <div className="sq-trophy-progress">
      <div className="sq-trophy-progress-caption">
        <span>
          {formatProgress(item, item.progress)} /{" "}
          {formatProgress(item, item.target)}
        </span>
      </div>
      <progress aria-label={label} value={item.progress} max={item.target} />
    </div>
  );
}

function formatProgress(item: AchievementDto, value: number) {
  switch (item.unit) {
    case "meters":
      return value < 1000
        ? `${formatMetricNumber(value)} m`
        : kilometers(value);
    case "elevation":
      return `${formatMetricNumber(value)} m D+`;
    case "seconds": {
      const minutes = Math.floor(value / 60);
      return `${minutes} min${value % 60 ? ` ${value % 60} s` : ""}`;
    }
    case "days":
      return `${value} j`;
    case "weeks":
      return `${value} sem.`;
    case "sports":
      return `${value} disciplines`;
    case "activities":
      return `${value} sorties`;
    default:
      return `${value}`;
  }
}
export default function AchievementsPanel({
  refresh,
  account,
  onReward,
}: {
  refresh: number;
  account: string | undefined;
  onReward: () => void;
}) {
  const [collection, setCollection] = useState<AchievementCollection>();
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<string>();
  const [claimError, setClaimError] = useState<string>();
  const sending = useRef(false);
  const { showToast } = useToasts();

  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    const session = apiClient.authSessionVersion;
    setLoadError(false);
    apiClient.getAchievements(controller.signal).then(
      (data) => {
        if (
          !controller.signal.aborted &&
          session === apiClient.authSessionVersion
        )
          setCollection(data);
      },
      () => {
        if (
          !controller.signal.aborted &&
          session === apiClient.authSessionVersion
        )
          setLoadError(true);
      },
    );
    return () => controller.abort();
  }, [account, refresh, retry]);

  async function claim(id: string, xpReward: number) {
    if (sending.current) return;
    sending.current = true;
    setPending(id);
    setClaimError(undefined);
    const session = apiClient.authSessionVersion;
    // Réclamation optimiste : le bouton se ferme tout de suite, la requête suit.
    const setStatus = (status: "claimable" | "claimed") =>
      setCollection(
        (current) =>
          current && {
            ...current,
            achievements: current.achievements.map((item) =>
              item.id === id ? { ...item, status } : item,
            ),
          },
      );
    setStatus("claimed");
    try {
      await apiClient.claimAchievement(id);
      if (session !== apiClient.authSessionVersion) return;
      setRetry((value) => value + 1);
      // Confirme la récompense tout de suite : le rechargement peut dépasser 400 ms.
      showToast({
        tone: "success",
        message: `Trophée récupéré : ${formatProgressPoints(xpReward)}`,
      });
      onReward();
    } catch {
      if (session === apiClient.authSessionVersion) {
        setStatus("claimable");
        setClaimError(id);
      }
    } finally {
      sending.current = false;
      setPending(undefined);
    }
  }

  function reward(item: AchievementDto) {
    if (item.status !== "claimable") return null;
    // Forme longue visible : le nom du bouton doit reprendre son texte (WCAG 2.5.3).
    const claimLabel = `Récupérer ${formatProgressPoints(item.xpReward)}`;
    return (
      <div>
        <button
          type="button"
          className="sq-trophy-action"
          disabled={pending !== undefined}
          onClick={() => void claim(item.id, item.xpReward)}
          aria-label={`${claimLabel} : ${item.name}`}
        >
          {pending === item.id ? "Récupération…" : claimLabel}
        </button>
        {claimError === item.id && (
          <p role="alert">Impossible de récupérer la récompense. Réessaie.</p>
        )}
      </div>
    );
  }

  const items = collection?.achievements ?? [];
  const single = items.filter((item) => !item.familyId);
  const familyIds = new Set(
    items.flatMap(({ familyId }) => (familyId ? [familyId] : [])),
  );
  const families = [...familyIds].flatMap((id) => {
    const tiers = items
      .filter((item) => item.familyId === id)
      .sort((a, b) => a.target - b.target);
    const reached = tiers.filter((item) => item.status !== "locked");
    const best = reached.at(-1);
    const next = tiers
      .slice(best ? tiers.indexOf(best) + 1 : 0)
      .find((item) => item.status === "locked");
    const tier = best ?? next;
    return tier
      ? [
          {
            id,
            tier,
            best,
            next,
            earlierRewards: reached.filter(
              (item) => item.id !== best?.id && item.status === "claimable",
            ),
          },
        ]
      : [];
  });
  const cards = [
    ...families.map((family) => ({ item: family.tier, family })),
    ...single.map((item) => ({ item, family: undefined })),
  ].sort(
    (a, b) =>
      rarities.indexOf(a.item.rarity ?? "common") -
        rarities.indexOf(b.item.rarity ?? "common") ||
      a.item.name.localeCompare(b.item.name, "fr"),
  );
  const unlocked = cards.filter(({ item }) => item.status !== "locked").length;

  return (
    <section
      className="sq-profile-section"
      aria-label="Accomplissements et trophées"
    >
      <div className="sq-profile-section-header">
        <h2 className="sq-section-title">Accomplissements &amp; Trophées</h2>
        {collection && (
          <span className="sq-badge sq-badge-gold">
            {unlocked} / {cards.length}
          </span>
        )}
      </div>
      {loadError && (
        <p role="status">
          Impossible de charger les trophées.{" "}
          <button
            type="button"
            className="sq-trophy-action"
            onClick={() => setRetry((value) => value + 1)}
          >
            Réessayer
          </button>
        </p>
      )}
      {account && !collection && !loadError && (
        <p role="status">Chargement des trophées…</p>
      )}
      {!account && <p>Connecte-toi pour voir tes trophées.</p>}
      {collection && items.length === 0 && <p>Aucun trophée disponible.</p>}
      {cards.length > 0 &&
        [true, false].map((obtained) => {
          const heading = obtained
            ? "Trophées débloqués"
            : "Trophées verrouillés";
          const sectionCards = cards.filter(
            ({ item }) => (item.status !== "locked") === obtained,
          );
          return (
            <section
              key={heading}
              className="sq-trophy-group"
              aria-label={heading}
            >
              <h3>{heading}</h3>
              {sectionCards.length === 0 && (
                <p>
                  {obtained
                    ? "Aucun trophée débloqué."
                    : "Tous les trophées sont débloqués."}
                </p>
              )}
              {sports.map(([sport, sportName]) => {
                const sportCards = sectionCards.filter(
                  ({ item, family }) =>
                    (item.sport ??
                      (family?.id === "run-distance" ? "run" : "")) === sport,
                );
                if (!sportCards.length) return null;
                return (
                  <section
                    key={sport}
                    className="sq-trophy-sport"
                    aria-label={sportName}
                  >
                    <h4>{sportName}</h4>
                    <div className="sq-profile-badges-grid">
                      {sportCards.map(({ item, family }) => {
                        if (family) {
                          const { id, tier, best, next, earlierRewards } =
                            family;
                          const title = familyTitles[id] ?? tier.name;
                          const namedDistance =
                            tier.id === "first-run-half-marathon" ||
                            tier.id === "first-run-marathon";
                          const description =
                            id === "run-distance" && best
                              ? namedDistance
                                ? `${tier.name} · ${kilometers(tier.target)}`
                                : `${kilometers(tier.target)} en une sortie`
                              : tier.description;
                          return (
                            <RpgBadgeCard
                              key={id}
                              className={`sq-trophy-${tier.rarity}`}
                              name={title}
                              trophyId={selectedTrophyId(tier.id)}
                              icon={
                                id === "run-distance"
                                  ? trophyOutline
                                  : fitnessOutline
                              }
                              description={description}
                              unlocked={Boolean(best)}
                            >
                              {next && next.target > 1 ? (
                                <TrophyProgress
                                  item={next}
                                  label={`Progression de ${title} vers ${next.name}`}
                                />
                              ) : !next ? (
                                <p className="sq-trophy-progress">
                                  Palier maximal atteint
                                </p>
                              ) : best ? (
                                <p className="sq-trophy-progress">
                                  {next.description}
                                </p>
                              ) : null}
                              {reward(tier)}
                              {earlierRewards.length > 0 && (
                                <details className="sq-trophy-progress">
                                  <summary>
                                    Bonus des paliers précédents
                                  </summary>
                                  {earlierRewards.map((item) => (
                                    <div key={item.id}>
                                      <strong>{item.name}</strong>
                                      {reward(item)}
                                    </div>
                                  ))}
                                </details>
                              )}
                            </RpgBadgeCard>
                          );
                        }
                        return (
                          <RpgBadgeCard
                            key={item.id}
                            name={item.name}
                            trophyId={selectedTrophyId(item.id)}
                            icon={trophyIcons[item.id]}
                            className={`sq-trophy-${item.rarity ?? "common"}`}
                            description={
                              trophyDescriptions[item.id] ?? item.description
                            }
                            unlocked={item.status !== "locked"}
                          >
                            {item.obtainedAt && (
                              <small className="sq-trophy-date">
                                Obtenu le{" "}
                                <time dateTime={item.obtainedAt}>
                                  {new Intl.DateTimeFormat("fr-FR", {
                                    dateStyle: "medium",
                                  }).format(new Date(item.obtainedAt))}
                                </time>
                              </small>
                            )}
                            {item.status === "locked"
                              ? item.target > 1 && (
                                  <TrophyProgress
                                    item={item}
                                    label={`Progression de ${item.name}`}
                                  />
                                )
                              : reward(item)}
                          </RpgBadgeCard>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </section>
          );
        })}
    </section>
  );
}
