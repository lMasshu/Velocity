import { IonIcon } from "@ionic/react";
import {
  chevronDownOutline,
  chevronUpOutline,
  compassOutline,
  flameOutline,
  mapOutline,
  triangleOutline,
  trophyOutline,
} from "ionicons/icons";
import { useEffect, useId, useState } from "react";
import {
  ApiError,
  apiClient,
  type FriendAchievementsDto,
  type FriendTrophyDto,
  type SportRecordDto,
  type TrophyRarity,
} from "../../services/apiClient";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import { practicedSportDisplay } from "../../services/practicedSports";
import TrophyMedal, { selectedTrophyId } from "../../components/TrophyMedal";
import "./FriendTrophies.css";

const NBSP = "\u00a0";

/** Trophées visibles avant « Voir les N trophées ». */
export const VISIBLE_TROPHIES = 6;

const RARITY_LABELS: Record<TrophyRarity, string> = {
  legendary: "Légendaire",
  epic: "Épique",
  rare: "Rare",
  uncommon: "Peu commune",
  common: "Commune",
};

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; showcase: FriendAchievementsDto }
  | { kind: "forbidden" }
  | { kind: "error" };

interface ExploitTile {
  key: string;
  icon: string;
  label: string;
  value: string;
  sport?: SportRecordDto["sport"];
  detail?: string;
}

function formatDistance(meters: number): string {
  return meters < 1000
    ? `${formatMetricNumber(meters)}${NBSP}m`
    : `${formatMetricNumber(meters / 1000, { maximumFractionDigits: 1 })}${NBSP}km`;
}

/** Records à afficher : une tuile vide (aucune sortie, aucun défi du jour) n'apporte rien. */
function exploitTiles(
  exploits: FriendAchievementsDto["exploits"],
): ExploitTile[] {
  const tiles: ExploitTile[] = [];
  if (exploits.longestDistance) {
    tiles.push({
      key: "distance",
      icon: mapOutline,
      label: "Plus longue sortie",
      value: formatDistance(exploits.longestDistance.value),
      sport: exploits.longestDistance.sport,
    });
  }
  if (exploits.biggestClimb) {
    tiles.push({
      key: "climb",
      icon: triangleOutline,
      label: "Plus gros dénivelé",
      value: `${formatMetricNumber(exploits.biggestClimb.value)}${NBSP}m${NBSP}D+`,
      sport: exploits.biggestClimb.sport,
    });
  }
  if (exploits.bestWeeklyStreak > 0) {
    const weeks = exploits.bestWeeklyStreak;
    tiles.push({
      key: "streak",
      icon: flameOutline,
      label: "Meilleure série",
      value: `${formatMetricNumber(weeks)}${NBSP}semaine${weeks > 1 ? "s" : ""}`,
      detail: "avec au moins une sortie",
    });
  }
  if (exploits.questsCompleted > 0) {
    tiles.push({
      key: "quests",
      icon: compassOutline,
      label: "Défis du jour réussis",
      value: formatMetricNumber(exploits.questsCompleted),
    });
  }
  return tiles;
}

/**
 * Trophées acquis et records d'un autre joueur. Réservés à ses abonnés : sans suivi,
 * une invitation remplace la vitrine et rien n'est demandé au serveur.
 */
export default function FriendTrophies({
  playerId,
  visible,
}: {
  playerId: string;
  visible: boolean;
}) {
  const titleId = useId();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    apiClient.getFriendAchievements(playerId, controller.signal).then(
      (showcase) => {
        if (!controller.signal.aborted) setState({ kind: "ready", showcase });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        // 403 : le suivi a changé entre-temps (désabonnement, compte passé en privé).
        setState(
          cause instanceof ApiError && cause.status === 403
            ? { kind: "forbidden" }
            : { kind: "error" },
        );
      },
    );
    return () => controller.abort();
  }, [playerId, visible, retry]);

  const showcase = visible && state.kind === "ready" ? state.showcase : null;

  return (
    <section
      className="sq-card friend-profile-panel friend-trophies"
      aria-labelledby={titleId}
    >
      <header className="friend-profile-panel-header">
        <h2 id={titleId}>Trophées et exploits</h2>
        {showcase && (
          <span className="sq-badge friend-trophies-count">
            {showcase.trophies.length}
            {NBSP}/{NBSP}
            {showcase.collectionSize}
            <span className="sq-visually-hidden"> trophées débloqués</span>
          </span>
        )}
      </header>

      {!visible || state.kind === "forbidden" ? (
        <p className="friend-profile-empty">
          {visible
            ? "Ces trophées sont réservés à ses amis."
            : "Suis ce joueur pour voir ses trophées et ses exploits."}
        </p>
      ) : state.kind === "loading" ? (
        <TrophiesSkeleton />
      ) : state.kind === "error" ? (
        <div className="friend-trophies-error">
          <p role="alert">Impossible de charger ses trophées.</p>
          <button
            type="button"
            className="sq-button-secondary"
            onClick={() => setRetry((value) => value + 1)}
          >
            Réessayer
          </button>
        </div>
      ) : (
        <Showcase showcase={state.showcase} />
      )}
    </section>
  );
}

function Showcase({ showcase }: { showcase: FriendAchievementsDto }) {
  const tiles = exploitTiles(showcase.exploits);
  const { trophies } = showcase;

  if (tiles.length === 0 && trophies.length === 0) {
    return (
      <p className="friend-profile-empty">
        Pas encore de trophée ni d’exploit : ses premières sorties et ses
        premiers défis du jour les débloqueront.
      </p>
    );
  }

  return (
    <>
      {tiles.length > 0 && (
        <dl className="friend-exploits">
          {tiles.map((tile) => (
            <ExploitCard key={tile.key} tile={tile} />
          ))}
        </dl>
      )}
      {trophies.length > 0 ? (
        <TrophyList trophies={trophies} />
      ) : (
        <p className="friend-profile-empty">
          Aucun trophée débloqué pour l’instant.
        </p>
      )}
    </>
  );
}

function ExploitCard({ tile }: { tile: ExploitTile }) {
  const sport = practicedSportDisplay(tile.sport);
  return (
    <div>
      <dt>
        <IonIcon icon={tile.icon} aria-hidden="true" />
        {tile.label}
      </dt>
      <dd>
        <span className="friend-exploit-value">{tile.value}</span>
        {sport ? (
          <span className="friend-exploit-detail">
            <IonIcon icon={sport.icon} aria-hidden="true" />
            {sport.label}
          </span>
        ) : (
          tile.detail && (
            <span className="friend-exploit-detail">{tile.detail}</span>
          )
        )}
      </dd>
    </div>
  );
}

function TrophyList({ trophies }: { trophies: FriendTrophyDto[] }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? trophies : trophies.slice(0, VISIBLE_TROPHIES);

  return (
    <>
      <ul className="friend-trophies-list" id={listId} aria-label="Trophées">
        {shown.map((trophy) => (
          <TrophyRow key={trophy.id} trophy={trophy} />
        ))}
      </ul>
      {trophies.length > VISIBLE_TROPHIES && (
        <button
          type="button"
          className="friend-trophies-toggle"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Afficher moins" : `Voir les ${trophies.length} trophées`}
          <IonIcon
            icon={expanded ? chevronUpOutline : chevronDownOutline}
            aria-hidden="true"
          />
        </button>
      )}
    </>
  );
}

function TrophyRow({ trophy }: { trophy: FriendTrophyDto }) {
  const sport = practicedSportDisplay(trophy.sport);
  const trophyId = selectedTrophyId(trophy.id);
  return (
    <li className={`friend-trophy sq-trophy-${trophy.rarity}`}>
      <span
        className={`friend-trophy-medal${trophyId ? " friend-trophy-medal-custom" : ""}`}
        aria-hidden="true"
      >
        {trophyId ? (
          <TrophyMedal id={trophyId} />
        ) : (
          <IonIcon icon={sport?.icon ?? trophyOutline} />
        )}
      </span>
      <div className="friend-trophy-text">
        <p className="friend-trophy-name">{trophy.name}</p>
        <p className="friend-trophy-meta">
          <span className="friend-trophy-rarity">
            {RARITY_LABELS[trophy.rarity]}
          </span>
          {" · "}
          {sport?.label ?? "Toutes disciplines"}
        </p>
        <p className="friend-trophy-desc">{trophy.description}</p>
      </div>
    </li>
  );
}

function TrophiesSkeleton() {
  return (
    <>
      <p role="status" className="sq-visually-hidden">
        Chargement des trophées…
      </p>
      <div className="friend-exploits" aria-hidden="true">
        <div className="sq-skeleton friend-trophies-skeleton-tile" />
        <div className="sq-skeleton friend-trophies-skeleton-tile" />
      </div>
      <div className="friend-trophies-list" aria-hidden="true">
        <div className="sq-skeleton friend-trophies-skeleton-row" />
        <div className="sq-skeleton friend-trophies-skeleton-row" />
        <div className="sq-skeleton friend-trophies-skeleton-row" />
      </div>
    </>
  );
}
