import ScrollRail from "../../components/ScrollRail";
import {
  IonButton,
  IonContent,
  IonIcon,
  IonPage,
  IonSearchbar,
  IonSpinner,
  IonToolbar,
} from "@ionic/react";
import {
  lockClosedOutline,
  peopleCircleOutline,
  peopleOutline,
  personAddOutline,
  pulseOutline,
  trophyOutline,
} from "ionicons/icons";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useMatch, useNavigate } from "react-router-dom";
import AbbreviatedText, {
  type AbbreviatedTextProps,
} from "../../components/AbbreviatedText";
import ProfileTabs, { ProfileTab } from "../../components/ProfileTabs";
import { panelId, tabId } from "../../components/profileTabIds";
import FriendActivityCard from "./FriendActivityCard";
import PlayerAvatar from "../../components/PlayerAvatar";
import TopBar from "../../components/TopBar";
import FriendSuggestions from "./FriendSuggestions";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import TeamsPanel from "../teams/TeamsPanel";
import { periodRange, SPORTS } from "../../services/activityStats";
import {
  apiClient,
  FriendActivityDto,
  FriendSuggestionsDto,
  LeaderboardEntryDto,
  PublicPlayerDto,
  SearchedPlayerDto,
} from "../../services/apiClient";
import { practicedSportDisplay } from "../../services/practicedSports";
import { formatProgressPoints } from "../../services/progressPoints";
import { TEAMS_TAB_PATH } from "../../services/teamsDto";
import { readLastSport } from "../../services/workoutSport";
import {
  isLeaderboardChoice,
  type LeaderboardChoice,
  leaderboardFilter,
  leaderboardScore,
  leaderboardSubtitle,
  OTHER_LEADERBOARDS,
} from "./leaderboardChoice";
import "./FriendSearch.css";

/** Délai avant d'interroger l'API pendant la frappe. */
export const SEARCH_DEBOUNCE_MS = 250;
/** Propositions affichées sous la barre de recherche. */
export const DROPDOWN_LIMIT = 8;
/** Membres listés dans l'onglet Communauté (la recherche permet de trouver les autres). */
export const MEMBERS_LIMIT = 20;
/** Bulles d'amis affichées ; au-delà, « Voir tout ». */
export const VISIBLE_FRIENDS = 4;

type FriendsTabId = "community" | "activities" | "teams";

const TABS_PREFIX = "friends";
const FRIENDS_TABS: ProfileTab<FriendsTabId>[] = [
  { id: "community", label: "Communauté", icon: peopleOutline },
  { id: "activities", label: "Activités des amis", icon: pulseOutline },
  { id: "teams", label: "Équipes", icon: peopleCircleOutline },
];

/**
 * Adresse de chaque onglet : le détail d'une sortie revient sur « ?onglet=activites », le
 * profil d'un coéquipier et les notifications d'équipe mènent à « ?onglet=equipes ».
 */
const TAB_PATHS: Record<FriendsTabId, string> = {
  community: "/amis",
  activities: "/amis?onglet=activites",
  teams: TEAMS_TAB_PATH,
};

/** Onglet demandé par le paramètre « onglet » de l'adresse (valeurs de TAB_PATHS). */
function tabFromSearch(search: string): FriendsTabId | null {
  switch (new URLSearchParams(search).get("onglet")) {
    case "activites":
      return "activities";
    case "equipes":
      return "teams";
    default:
      return null;
  }
}

/** Médailles du podium, par rang (1er, 2e, 3e). */
const PODIUM_STYLES = [
  { medal: "🥇", className: "podium-gold" },
  { medal: "🥈", className: "podium-silver" },
  { medal: "🥉", className: "podium-bronze" },
];

/** Espace insécable : sur écran étroit, la ligne ne se coupe qu'après le point médian. */
const NBSP = "\u00a0";

/**
 * « Niveau 8 · 7 000 pts » sous le pseudo d'un membre, lu « Niveau 8 · 7 000 points
 * de progression » : la ligne doit tenir entre l'avatar et le bouton Suivre.
 */
function levelSummary(player: PublicPlayerDto): AbbreviatedTextProps {
  const level = `Niveau${NBSP}${player.level}`;
  return {
    short: `${level} · ${formatProgressPoints(player.experience, { form: "short" })}`,
    long: `${level} · ${formatProgressPoints(player.experience)}`,
  };
}

interface PlayerCardProps {
  player: PublicPlayerDto;
  subtitle?: string;
  following: boolean;
  pending: boolean;
  onToggle: () => void;
}

/**
 * Sous le pseudo : la spécialité quand le joueur l'a renseignée (elle remplace ses
 * points de progression), sinon son niveau et ses points. Le niveau figure déjà sur la
 * pastille de l'avatar : avec une spécialité, il n'est lu que par les lecteurs d'écran,
 * pour laisser au sport toute la largeur sur un écran étroit.
 */
const PlayerMeta: React.FC<{ player: PublicPlayerDto }> = ({ player }) => {
  const sport = practicedSportDisplay(player.practicedSport);
  if (!sport)
    return (
      <span className="friends-city">
        <AbbreviatedText {...levelSummary(player)} />
      </span>
    );
  return (
    <>
      <IonIcon
        icon={sport.icon}
        className="friends-sport-icon"
        aria-hidden="true"
      />
      <span className="friends-sport-label">
        <span className="sq-visually-hidden">Sport pratiqué : </span>
        {sport.label}
      </span>
      <span className="sq-visually-hidden">, niveau {player.level}</span>
    </>
  );
};

/** Carte d'un joueur et action de suivi. */
const PlayerCard: React.FC<PlayerCardProps> = ({
  player,
  subtitle,
  following,
  pending,
  onToggle,
}) => {
  const metaId = useId();
  const isPrivate = player.accountVisibility === "private";
  return (
    <article
      className="friends-card"
      role="listitem"
      aria-label={player.username}
    >
      <Link
        className="friends-card-main friends-profile-link"
        to={`/amis/${encodeURIComponent(player.id)}`}
        aria-label={`Voir le profil de ${player.username}`}
        aria-describedby={metaId}
      >
        <div className="friends-avatar-wrap">
          <PlayerAvatar
            username={player.username}
            avatarUrl={player.avatarUrl}
            frame={player.equippedFrame}
            className="friends-avatar"
          />
          <span
            className="friends-level-tag"
            aria-label={`Niveau ${player.level}`}
          >
            {player.level}
          </span>
        </div>
        <div className="friends-info">
          <div className="friends-name-row">
            <span className="friends-username">{player.username}</span>
            {isPrivate && (
              <IonIcon
                icon={lockClosedOutline}
                className="friends-private-icon"
                aria-hidden="true"
              />
            )}
          </div>
          <div className="friends-meta-row" id={metaId}>
            {subtitle === undefined ? (
              <PlayerMeta player={player} />
            ) : (
              <span className="friends-city">{subtitle}</span>
            )}
            {isPrivate && (
              <span className="sq-visually-hidden">, compte privé</span>
            )}
          </div>
        </div>
      </Link>

      <IonButton
        size="small"
        shape="round"
        fill={following ? "outline" : "solid"}
        className={
          following ? "friends-follow-btn is-following" : "friends-follow-btn"
        }
        disabled={pending}
        aria-label={`${following ? "Ne plus suivre" : "Suivre"} ${player.username}`}
        onClick={onToggle}
      >
        {!following && (
          <IonIcon slot="start" icon={personAddOutline} aria-hidden="true" />
        )}
        {following ? "Ne plus suivre" : "Suivre"}
      </IonButton>
    </article>
  );
};

const FriendSearch: React.FC = () => {
  const active = Boolean(useMatch("/amis"));
  const location = useLocation();
  const navigate = useNavigate();
  // La page reste montée sur les autres routes : seule une adresse « /amis?onglet=… »
  // demande un onglet (le profil utilise le même paramètre).
  const requestedTab = active ? tabFromSearch(location.search) : null;
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<FriendsTabId>(
    requestedTab ?? "community",
  );
  const [friends, setFriends] = useState<PublicPlayerDto[]>([]);
  const [showAllFriends, setShowAllFriends] = useState(false);
  const [suggestions, setSuggestions] = useState<FriendSuggestionsDto | null>(
    null,
  );
  const [suggestionsError, setSuggestionsError] = useState(false);
  const suggestionsRequest = useRef<AbortController | null>(null);
  const [members, setMembers] = useState<SearchedPlayerDto[] | null>(null);
  const [matches, setMatches] = useState<SearchedPlayerDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[] | null>(
    null,
  );
  /** Classement affiché : la distance du dernier sport enregistré sur l'appareil au départ. */
  const [leaderboardChoice, setLeaderboardChoice] =
    useState<LeaderboardChoice>(readLastSport);
  // Lu par `loadLeaderboard` (stable) ; le numéro écarte une réponse arrivée après un autre choix.
  const leaderboardChoiceRef = useRef(leaderboardChoice);
  const leaderboardRequest = useRef(0);
  const [feed, setFeed] = useState<FriendActivityDto[] | null>(null);
  /** Joueurs en cours de (dé)suivi : bouton désactivé le temps de la requête. */
  const [pending, setPending] = useState<Set<string>>(new Set());
  /**
   * Suivi affiché pour les joueurs dont la requête n'est pas encore revenue :
   * la carte répond tout de suite, l'état du serveur reprend la main ensuite.
   */
  const [followOverrides, setFollowOverrides] = useState<Map<string, boolean>>(
    new Map(),
  );
  const searchbar = useRef<HTMLIonSearchbarElement>(null);
  useEffect(() => {
    void searchbar.current?.getInputElement().then((input) => {
      input.setAttribute("aria-label", "Rechercher un joueur");
    });
  }, []);

  const trimmedQuery = query.trim();

  // Retour du détail d'une sortie d'ami ou du profil d'un coéquipier, notification d'équipe :
  // l'adresse rouvre l'onglet demandé.
  useEffect(() => {
    if (requestedTab) setActiveTab(requestedTab);
  }, [requestedTab]);

  /** Change d'onglet et le reflète dans l'adresse, sans nouvelle entrée d'historique. */
  const selectTab = (tab: FriendsTabId) => {
    setActiveTab(tab);
    if (active) navigate(TAB_PATHS[tab], { replace: true });
  };

  const followedIds = useMemo(
    () => new Set(friends.map((friend) => friend.id)),
    [friends],
  );
  /** État affiché : la bascule locale prime jusqu'à la réponse du serveur. */
  const isFollowing = (id: string) =>
    followOverrides.get(id) ?? followedIds.has(id);

  // L'ancienne liste reste affichée pendant un rechargement : on en retire les joueurs suivis
  // entre-temps (depuis leur profil, ou avant un rechargement en échec). Seule la carte dont
  // le suivi est en cours reste, bouton désactivé, jusqu'à la nouvelle liste.
  const visibleSuggestions = useMemo(
    () =>
      suggestions === null
        ? null
        : {
            ...suggestions,
            suggestions: suggestions.suggestions.filter(
              (player) => !followedIds.has(player.id) || pending.has(player.id),
            ),
          },
    [suggestions, followedIds, pending],
  );

  const loadFriends = useCallback(async () => {
    try {
      setFriends(await apiClient.getFriends());
    } catch {
      setError("Impossible de charger tes amis.");
    }
  }, []);

  const loadFeed = useCallback(async () => {
    try {
      setFeed(await apiClient.getFriendsActivities());
    } catch {
      setFeed([]);
      setError("Impossible de charger les activités de tes amis.");
    }
  }, []);

  // Semaine en cours (lundi 00:00 → lundi suivant, heure du téléphone).
  const loadLeaderboard = useCallback(async () => {
    const week = periodRange("week", new Date());
    const request = ++leaderboardRequest.current;
    try {
      const entries = await apiClient.getFriendsLeaderboard(
        week.from,
        week.to,
        leaderboardFilter(leaderboardChoiceRef.current),
      );
      if (request === leaderboardRequest.current) setLeaderboard(entries);
    } catch {
      if (request !== leaderboardRequest.current) return;
      setLeaderboard([]);
      setError("Impossible de charger le classement entre amis.");
    }
  }, []);

  const changeLeaderboardChoice = (choice: LeaderboardChoice) => {
    leaderboardChoiceRef.current = choice;
    setLeaderboardChoice(choice);
    setLeaderboard(null);
    void loadLeaderboard();
  };

  const loadSuggestions = useCallback(async () => {
    suggestionsRequest.current?.abort();
    const controller = new AbortController();
    suggestionsRequest.current = controller;
    // Les suggestions affichées restent en place pendant le rechargement : pas de saut après un suivi.
    setSuggestionsError(false);
    try {
      const next = await apiClient.getFriendSuggestions(controller.signal);
      if (!controller.signal.aborted) setSuggestions(next);
    } catch {
      if (!controller.signal.aborted) setSuggestionsError(true);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    setError(null);
    void loadFriends();
    void loadLeaderboard();
    void loadFeed();
    void loadSuggestions();
    apiClient
      .searchPlayers("", MEMBERS_LIMIT)
      .then(setMembers)
      .catch(() => {
        setMembers([]);
        setError("Impossible de charger les membres.");
      });
    return () => suggestionsRequest.current?.abort();
  }, [active, loadFriends, loadLeaderboard, loadFeed, loadSuggestions]);

  // Propositions sous la barre de recherche, après une courte pause de frappe.
  useEffect(() => {
    if (!trimmedQuery) {
      setMatches([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      apiClient
        .searchPlayers(trimmedQuery, DROPDOWN_LIMIT)
        .then((players) => {
          if (!cancelled) setMatches(players);
        })
        .catch(() => {
          if (!cancelled) setError("Recherche impossible pour le moment.");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmedQuery]);

  /** Suit ou ne suit plus un joueur, puis recharge ce qui en dépend. */
  const updateFollow = async (player: PublicPlayerDto, follow: boolean) => {
    setPending((current) => new Set(current).add(player.id));
    setFollowOverrides((current) => new Map(current).set(player.id, follow));
    setError(null);
    try {
      if (follow) await apiClient.followPlayer(player.id);
      else await apiClient.unfollowPlayer(player.id);
      await Promise.all([
        loadFriends(),
        loadLeaderboard(),
        loadFeed(),
        loadSuggestions(),
      ]);
    } catch {
      setError(
        follow
          ? `Impossible de suivre ${player.username}.`
          : `Impossible de ne plus suivre ${player.username}.`,
      );
    } finally {
      setFollowOverrides((current) => {
        const next = new Map(current);
        next.delete(player.id);
        return next;
      });
      setPending((current) => {
        const next = new Set(current);
        next.delete(player.id);
        return next;
      });
    }
  };

  /** Inverse le suivi d'un joueur affiché avec son état (« Suivre » ou « Ne plus suivre »). */
  const toggleFollow = (player: PublicPlayerDto) =>
    updateFollow(player, !isFollowing(player.id));

  const cardProps = (player: PublicPlayerDto) => ({
    player,
    following: isFollowing(player.id),
    pending: pending.has(player.id),
    onToggle: () => void toggleFollow(player),
  });

  /** Même instant de référence pour toutes les dates du fil. */
  const now = new Date();

  const podium = (leaderboard ?? []).slice(0, 3);
  const me = leaderboard?.find((entry) => entry.isMe);
  const meOffPodium = me !== undefined && !podium.includes(me);

  const renderPodiumStep = (entry: LeaderboardEntryDto, position: number) => {
    // La médaille suit le rang : des joueurs à égalité partagent la même. La place dans
    // la liste ne sert qu'à un rang inattendu, hors du podium.
    const style = PODIUM_STYLES[entry.rank - 1] ?? PODIUM_STYLES[position];
    return (
      <div
        key={entry.id}
        className={`guild-podium-step ${style.className}${entry.isMe ? " is-me" : ""}`}
        role="listitem"
        aria-label={`Rang ${entry.rank} : ${entry.isMe ? "toi" : entry.username}, ${leaderboardScore(entry, leaderboardChoice)}`}
      >
        <div className="guild-podium-medal" aria-hidden="true">
          {style.medal}
        </div>
        <div className="guild-podium-avatar-container" aria-hidden="true">
          <PlayerAvatar
            username={entry.username}
            avatarUrl={entry.avatarUrl}
            frame={entry.equippedFrame}
            className="friends-avatar guild-podium-avatar"
          />
          <span className="guild-podium-rank-tag">#{entry.rank}</span>
        </div>
        <span className="guild-podium-username" aria-hidden="true">
          {entry.isMe ? "Toi" : entry.username}
        </span>
        <span className="guild-podium-score" aria-hidden="true">
          {leaderboardScore(entry, leaderboardChoice, "short")}
        </span>
        <span className="guild-podium-level" aria-hidden="true">
          Niv. {entry.level}
        </span>
      </div>
    );
  };

  /** « Voir tout » dès que toutes les bulles sont occupées. */
  const canShowAllFriends = friends.length >= VISIBLE_FRIENDS;
  const hiddenFriends = friends.length - VISIBLE_FRIENDS;

  const panelProps = (id: FriendsTabId) => ({
    role: "tabpanel",
    id: panelId(TABS_PREFIX, id),
    "aria-labelledby": tabId(TABS_PREFIX, id),
    tabIndex: 0,
    className: "sq-profile-tab-panel",
  });

  return (
    <IonPage>
      {/* Barre commune des onglets, avec la recherche de pseudo en dessous */}
      <TopBar title="Amis" className="friends-header">
        <IonToolbar className="friends-search-toolbar">
          <IonSearchbar
            ref={searchbar}
            placeholder="Chercher un pseudo…"
            debounce={0}
            value={query}
            data-testid="friends-searchbar"
            onIonInput={(event) => setQuery(event.detail.value ?? "")}
            onInput={(event: React.FormEvent<HTMLIonSearchbarElement>) => {
              const target = event.target as HTMLInputElement;
              if (target && typeof target.value === "string") {
                setQuery(target.value);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
            className="friends-searchbar"
          />
        </IonToolbar>

        {/* Propositions juste sous la barre, comme un moteur de recherche */}
        {trimmedQuery && (
          <div className="friends-search-dropdown">
            {searching && matches.length === 0 ? (
              <div className="friends-search-status" role="status">
                <IonSpinner name="crescent" aria-hidden="true" />
                <span>Recherche…</span>
              </div>
            ) : matches.length === 0 ? (
              <p className="friends-search-status" role="status">
                Aucun membre ne correspond à « {trimmedQuery} ».
              </p>
            ) : (
              <div
                className="friends-list"
                role="list"
                aria-label="Résultats de recherche"
              >
                {matches.map((player) => (
                  <PlayerCard key={player.id} {...cardProps(player)} />
                ))}
              </div>
            )}
          </div>
        )}
      </TopBar>

      <IonContent className="friends-page-content">
        <main className="friends-container">
          {error && (
            <p className="friends-error" role="alert">
              {error}
            </p>
          )}

          {/* Mes amis : les joueurs que je suis */}
          <section
            className="sq-card friends-bubbles-section"
            aria-label="Mes amis"
          >
            <div className="friends-bubbles-header">
              <span className="friends-bubbles-title">
                Mes amis • {friends.length}
              </span>
              {canShowAllFriends && (
                <button
                  type="button"
                  className="friends-see-all"
                  aria-expanded={showAllFriends}
                  aria-controls="friends-all-list"
                  onClick={() => setShowAllFriends((open) => !open)}
                >
                  {showAllFriends ? "Réduire" : "Voir tout"}
                </button>
              )}
            </div>

            {friends.length === 0 ? (
              <p className="friends-empty">
                Tu ne suis encore personne : trouve des coureurs ci-dessous.
              </p>
            ) : showAllFriends ? (
              <div
                id="friends-all-list"
                className="friends-list"
                role="list"
                aria-label="Tous mes amis"
              >
                {friends.map((friend) => (
                  <PlayerCard key={friend.id} {...cardProps(friend)} />
                ))}
              </div>
            ) : (
              <ScrollRail className="friends-bubbles-row" role="list">
                {friends.slice(0, VISIBLE_FRIENDS).map((friend) => (
                  <div
                    key={friend.id}
                    className="friends-bubble-item"
                    role="listitem"
                  >
                    <Link
                      className="friends-bubble-item friends-profile-link"
                      to={`/amis/${encodeURIComponent(friend.id)}`}
                      aria-label={`Voir le profil de ${friend.username}`}
                    >
                      <PlayerAvatar
                        username={friend.username}
                        avatarUrl={friend.avatarUrl}
                        frame={friend.equippedFrame}
                        className="friends-bubble-avatar"
                      />
                      <span className="friends-bubble-name">
                        {friend.username}
                      </span>
                    </Link>
                  </div>
                ))}
                {hiddenFriends > 0 && (
                  <button
                    type="button"
                    className="friends-bubble-item friends-bubble-more-btn"
                    aria-label={`Voir les ${hiddenFriends} autres amis`}
                    onClick={() => setShowAllFriends(true)}
                  >
                    <span className="friends-bubble-avatar bubble-more">
                      +{hiddenFriends}
                    </span>
                    <span className="friends-bubble-name">Voir tout</span>
                  </button>
                )}
              </ScrollRail>
            )}
          </section>

          <ProfileTabs
            tabs={FRIENDS_TABS}
            activeTab={activeTab}
            onChange={selectTab}
            idPrefix={TABS_PREFIX}
            label="Sections de la page Amis"
          />

          {activeTab === "community" && (
            <div {...panelProps("community")}>
              {/* Une carte ne fait que suivre : jamais de désabonnement depuis une suggestion */}
              <FriendSuggestions
                data={visibleSuggestions}
                failed={suggestionsError}
                pending={pending}
                onFollow={(player) => void updateFollow(player, true)}
                onRetry={() => void loadSuggestions()}
                onSearch={() => void searchbar.current?.setFocus()}
              />

              {/* Membres de la communauté, limités : la recherche sert à trouver les autres */}
              <section
                className="friends-list-section"
                aria-labelledby="friends-members-title"
              >
                <FriendsSectionHeading
                  id="friends-members-title"
                  icon={peopleOutline}
                  title="Membres de la communauté"
                  subtitle="Les personnes inscrites sur Velocity"
                />
                {members === null ? (
                  <div className="friends-search-status" role="status">
                    <IonSpinner name="crescent" aria-hidden="true" />
                    <span>Chargement…</span>
                  </div>
                ) : members.length === 0 ? (
                  <div className="friends-empty-card">
                    <p className="friends-empty">
                      Aucun autre membre inscrit pour le moment.
                    </p>
                  </div>
                ) : (
                  <>
                    <div
                      className="friends-list"
                      role="list"
                      aria-label="Membres"
                    >
                      {members.map((player) => (
                        <PlayerCard key={player.id} {...cardProps(player)} />
                      ))}
                    </div>
                    {members.length >= MEMBERS_LIMIT && (
                      <p className="friends-members-hint">
                        Seuls les {MEMBERS_LIMIT} premiers membres sont affichés
                        : utilise la recherche pour trouver les autres.
                      </p>
                    )}
                  </>
                )}
              </section>
            </div>
          )}

          {activeTab === "activities" && (
            <div {...panelProps("activities")}>
              {/* Classement entre amis : moi + mes amis, par sport, points ou contribution */}
              <section
                className="sq-card guild-leaderboard-card"
                aria-labelledby="guild-leaderboard-title"
              >
                <div className="guild-leaderboard-header">
                  <div className="guild-leaderboard-icon-wrap">
                    <IonIcon icon={trophyOutline} aria-hidden="true" />
                  </div>
                  <div className="guild-leaderboard-titles">
                    <h2
                      id="guild-leaderboard-title"
                      className="guild-leaderboard-title"
                    >
                      Classement entre amis
                    </h2>
                    <p className="guild-leaderboard-subtitle">
                      {leaderboardSubtitle(leaderboardChoice)}
                    </p>
                  </div>
                </div>

                <label className="guild-leaderboard-filter">
                  <span className="guild-leaderboard-filter-label">
                    Classer par
                  </span>
                  <select
                    value={leaderboardChoice}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (isLeaderboardChoice(value)) {
                        changeLeaderboardChoice(value);
                      }
                    }}
                  >
                    <optgroup label="Distance par sport">
                      {SPORTS.map((sport) => (
                        <option key={sport.id} value={sport.id}>
                          {sport.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Tous sports">
                      {OTHER_LEADERBOARDS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>

                {leaderboard === null ? (
                  <div className="friends-search-status" role="status">
                    <IonSpinner name="crescent" aria-hidden="true" />
                    <span>Chargement…</span>
                  </div>
                ) : (
                  <>
                    {/* Ordre visuel 2 – 1 – 3, ordre de lecture 1 – 2 – 3 */}
                    <div
                      className={`guild-podium guild-podium-size-${podium.length}`}
                      role="list"
                      aria-label="Podium de la semaine"
                    >
                      {podium.map((entry, position) =>
                        renderPodiumStep(entry, position),
                      )}
                    </div>
                    {meOffPodium && (
                      <p className="guild-my-rank">
                        Ta place : <strong>#{me.rank}</strong> sur{" "}
                        {leaderboard.length} ·{" "}
                        {leaderboardScore(me, leaderboardChoice)}
                      </p>
                    )}
                    {friends.length === 0 && (
                      <p className="friends-empty">
                        Suis des coureurs pour te mesurer à eux chaque semaine.
                      </p>
                    )}
                  </>
                )}
              </section>

              {/* Fil d'activités des amis : la sortie la plus récente en haut */}
              <section
                className="friends-feed-section"
                aria-labelledby="friends-feed-title"
              >
                <h2 id="friends-feed-title" className="sq-section-title">
                  Activités de mes amis
                </h2>
                {feed === null ? (
                  <div className="friends-search-status" role="status">
                    <IonSpinner name="crescent" aria-hidden="true" />
                    <span>Chargement…</span>
                  </div>
                ) : feed.length === 0 ? (
                  <div className="friends-empty-card">
                    <p className="friends-empty">
                      {friends.length === 0
                        ? "Suis des coureurs pour voir leurs sorties ici."
                        : "Tes amis n'ont encore enregistré aucune sortie."}
                    </p>
                  </div>
                ) : (
                  <div
                    className="friends-feed-list"
                    role="list"
                    aria-label="Sorties de mes amis"
                  >
                    {feed.map((activity) => (
                      <div key={activity.id} role="listitem">
                        <FriendActivityCard activity={activity} now={now} />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Monté seulement sur l'onglet Équipes : rien n'est lu avant qu'il soit choisi */}
          {activeTab === "teams" && (
            <div {...panelProps("teams")}>
              <TeamsPanel active={active} />
            </div>
          )}
        </main>
      </IonContent>
    </IonPage>
  );
};

export default FriendSearch;
