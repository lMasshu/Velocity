import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { apiClient, NotificationDto } from "../services/apiClient";
import { formatProgressPoints } from "../services/progressPoints";

/** Types produits par l'API : un suivi, ou un événement de jeu. */
export type NotificationType = NotificationDto["type"];

export interface AppNotification {
  id: string;
  type: NotificationType;
  message: string;
  /** Date ISO de l'événement. */
  createdAt: string;
  read: boolean;
  /** Joueur à l'origine d'un suivi ; absent pour un événement de jeu. */
  actor?: {
    id: string;
    username: string;
    level: number;
    avatarUrl?: string | null;
  };
  /** Je suis déjà l'auteur en retour. */
  followingBack?: boolean;
}

/** Ce dont le magasin a besoin de l'API (remplaçable dans les tests). */
export interface NotificationApi {
  getNotifications(): Promise<{
    notifications: NotificationDto[];
    unreadCount: number;
  }>;
  setNotificationsRead(
    ids: string[] | undefined,
    read: boolean,
  ): Promise<number>;
  followPlayer(playerId: string): Promise<void>;
}

export interface NotificationSnapshot {
  notifications: AppNotification[];
  /** Total des non lues côté serveur (pastille de la cloche). */
  unreadCount: number;
  /** Une première réponse de l'API est arrivée. */
  loaded: boolean;
}

/** Délai entre deux vérifications des nouvelles notifications. */
export const NOTIFICATION_POLL_MS = 30_000;

const quoted = (names: string[]) =>
  names.map((name) => `« ${name} »`).join(", ");

/**
 * Noms des trophées cités par un défi du jour réussi. L'API renvoie le `payload`
 * stocké tel quel : un élément sans nom (null, nombre, texte) est ignoré, au lieu
 * de faire échouer toute la réponse, liste et pastille comprises.
 */
function trophyNames(trophies: unknown): string[] {
  if (!Array.isArray(trophies)) return [];

  return trophies.flatMap((trophy: unknown) =>
    typeof trophy === "object" &&
    trophy !== null &&
    "name" in trophy &&
    typeof trophy.name === "string" &&
    trophy.name !== ""
      ? [trophy.name]
      : [],
  );
}

/**
 * Nom de l'équipe figé dans une notification d'équipe ou de duel ; `null` s'il manque ou
 * s'il est illisible : le message reste alors générique, sans écarter la notification.
 */
function teamNameOf(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("teamName" in data)) {
    return null;
  }
  const { teamName } = data;
  if (typeof teamName !== "string") return null;

  const name = teamName.trim();
  return name === "" ? null : name;
}

/**
 * Texte de la notification ; `null` si elle est incomplète ou d'un type inconnu.
 * Les défis collectifs ont des textes génériques : le nom figé dans les anciennes
 * notifications (`bossName`) n'est plus affiché. Le message d'un défi du jour
 * s'affiche sous l'étiquette « Défi du jour » de sa carte : il ne la répète pas
 * (« Réussi : +50 points de progression. »). Les équipes et les duels ne citent
 * qu'un nom d'équipe, jamais un joueur ni une distance : l'onglet Équipes, ouvert au
 * clic, fait foi.
 */
function notificationMessage(dto: NotificationDto): string | null {
  switch (dto.type) {
    case "follow":
      return dto.actor?.username
        ? `${dto.actor.username} a commencé à te suivre.`
        : null;
    case "raid_started":
      if (!dto.data) return null;
      return dto.data.national
        ? "Un nouveau défi collectif national commence !"
        : "Un nouveau défi collectif commence dans ta région !";
    case "raid_defeated":
      if (!dto.data) return null;
      return dto.data.xp > 0
        ? `Objectif collectif atteint ! Tu gagnes ${formatProgressPoints(dto.data.xp)} pour ta participation.`
        : "Objectif collectif atteint !";
    case "quest_completed": {
      if (!dto.data) return null;
      const reward =
        dto.data.xp > 0
          ? `Réussi : ${formatProgressPoints(dto.data.xp, { signed: true })}.`
          : "Réussi.";
      const trophies = trophyNames(dto.data.trophies);
      if (trophies.length === 0) return reward;
      return `${reward} ${trophies.length > 1 ? "Trophées débloqués" : "Trophée débloqué"} : ${quoted(trophies)} !`;
    }
    case "achievement":
      if (!dto.data?.trophy?.name) return null;
      return `Trophée débloqué : ${quoted([dto.data.trophy.name])} ! Récupère ses points de progression dans ton profil.`;
    case "team_invitation": {
      const team = teamNameOf(dto.data);
      return team
        ? `L’équipe ${quoted([team])} t’invite à la rejoindre.`
        : "Une équipe t’invite à la rejoindre.";
    }
    case "duel_received": {
      const team = teamNameOf(dto.data);
      return team
        ? `L’équipe ${quoted([team])} propose un duel à ton équipe.`
        : "Une équipe propose un duel à ton équipe.";
    }
    case "duel_selected": {
      const team = teamNameOf(dto.data);
      return team
        ? `Tu fais partie de la sélection du duel contre l’équipe ${quoted([team])}. Confirme ta participation.`
        : "Tu fais partie de la sélection d’un duel. Confirme ta participation.";
    }
    case "duel_closed":
      return "Un duel auquel tu as participé est terminé. Découvre le résultat.";
    case "reward_unlocked":
      if (!dto.data?.reward?.name) return null;
      return `Récompense débloquée : ${quoted([dto.data.reward.name])} ! Équipe-la dans les paramètres d’apparence.`;
    default:
      return null;
  }
}

export function toAppNotification(
  dto: NotificationDto,
): AppNotification | null {
  const message = notificationMessage(dto);
  if (message === null) return null;
  const base = {
    id: dto.id,
    type: dto.type,
    message,
    createdAt: dto.createdAt,
    read: dto.read,
  };
  return dto.type === "follow"
    ? { ...base, actor: dto.actor, followingBack: dto.followingBack }
    : base;
}

/**
 * Magasin partagé des notifications : chargées depuis l'API, lecture optimiste
 * (l'écran réagit tout de suite, l'API est prévenue ensuite).
 */
export function createNotificationReadState(api: NotificationApi = apiClient) {
  let snapshot: NotificationSnapshot = {
    notifications: [],
    unreadCount: 0,
    loaded: false,
  };
  /** Incrémenté à chaque changement local : une réponse plus ancienne est ignorée. */
  let localVersion = 0;
  /** Version de lecture par notification, pour que « Annuler » n'écrase pas une lecture plus récente. */
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();

  const set = (next: Partial<NotificationSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach((listener) => listener());
  };

  async function refresh(): Promise<void> {
    const startedAt = localVersion;
    try {
      const inbox = await api.getNotifications();
      // Un clic pendant la requête : cette réponse est déjà périmée.
      if (startedAt !== localVersion) return;
      set({
        notifications: inbox.notifications.flatMap(
          (dto) => toAppNotification(dto) ?? [],
        ),
        unreadCount: inbox.unreadCount,
        loaded: true,
      });
    } catch {
      // Réseau indisponible : on garde l'état actuel, le prochain passage réessaiera.
      if (!snapshot.loaded) set({ loaded: true });
    }
  }

  /** Envoie l'état de lecture à l'API puis aligne le compteur sur sa réponse. */
  function persist(ids: string[] | undefined, read: boolean) {
    localVersion += 1;
    const sentAt = localVersion;
    api
      .setNotificationsRead(ids, read)
      .then((unreadCount) => {
        if (sentAt === localVersion) set({ unreadCount });
      })
      .catch(() => void refresh());
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,

    read(id: string) {
      const target = snapshot.notifications.find((n) => n.id === id);
      if (!target || target.read) return;
      versions.set(id, (versions.get(id) ?? 0) + 1);
      set({
        notifications: snapshot.notifications.map((n) =>
          n.id === id ? { ...n, read: true } : n,
        ),
        unreadCount: Math.max(0, snapshot.unreadCount - 1),
      });
      persist([id], true);
    },

    /** Marque tout comme lu ; renvoie « Annuler », qui ne rétablit que ces lectures-là. */
    readAll(): () => void {
      const changed = new Map<string, number>();
      const notifications = snapshot.notifications.map((n) => {
        if (n.read) return n;
        const version = (versions.get(n.id) ?? 0) + 1;
        versions.set(n.id, version);
        changed.set(n.id, version);
        return { ...n, read: true };
      });
      set({ notifications, unreadCount: 0 });
      persist(undefined, true);

      let applied = false;
      return () => {
        if (applied) return;
        applied = true;
        const restore = [...changed].filter(
          ([id, version]) => versions.get(id) === version,
        );
        if (restore.length === 0) return;
        const ids = new Set(restore.map(([id]) => id));
        const next = snapshot.notifications.map((n) =>
          ids.has(n.id) ? { ...n, read: false } : n,
        );
        set({
          notifications: next,
          unreadCount: snapshot.unreadCount + restore.length,
        });
        persist([...ids], false);
      };
    },

    /** Suit l'auteur d'une notification en retour. */
    async followBack(actorId: string): Promise<void> {
      await api.followPlayer(actorId);
      localVersion += 1;
      set({
        notifications: snapshot.notifications.map((n) =>
          n.actor?.id === actorId ? { ...n, followingBack: true } : n,
        ),
      });
    },
  };
}

export type NotificationStore = ReturnType<typeof createNotificationReadState>;

export const NotificationReadContext = createContext<NotificationStore | null>(
  null,
);

export function useNotificationReadState() {
  const shared = useContext(NotificationReadContext);
  const [local] = useState(() => createNotificationReadState());
  const state = shared ?? local;
  const snapshot = useSyncExternalStore(
    state.subscribe,
    state.getSnapshot,
    state.getSnapshot,
  );
  return {
    ...snapshot,
    read: state.read,
    readAll: state.readAll,
    refresh: state.refresh,
    followBack: state.followBack,
  };
}

/**
 * Vérifie les nouvelles notifications au démarrage, à intervalle régulier
 * et quand l'appli revient au premier plan. À monter une seule fois, une fois connecté.
 */
export function useNotificationPolling(intervalMs = NOTIFICATION_POLL_MS) {
  const store = useContext(NotificationReadContext);
  useEffect(() => {
    if (!store) return;
    void store.refresh();
    const timer = window.setInterval(() => void store.refresh(), intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void store.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [store, intervalMs]);
}
