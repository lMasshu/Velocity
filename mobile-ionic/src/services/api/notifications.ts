import { MessagesApi } from "./messages";

/** Profil public d'un autre joueur (jamais d'e-mail). */
/** Trophée cité par une notification. */
export interface NotifiedTrophyDto {
  id: string;
  name: string;
}

interface NotificationBaseDto {
  id: string;
  createdAt: string;
  read: boolean;
}

/** « X a commencé à te suivre ». */
export interface FollowNotificationDto extends NotificationBaseDto {
  type: "follow";
  /** Je suis déjà l'auteur en retour. */
  followingBack: boolean;
  actor: {
    id: string;
    username: string;
    level: number;
    avatarUrl?: string | null;
  };
}

/** Événement de jeu : sans auteur, détaillé par `data`. */
export type GameNotificationDto = NotificationBaseDto &
  (
    | {
        type: "raid_started";
        data: { raidId: string; bossName: string; national: boolean };
      }
    | {
        type: "raid_defeated";
        data: { raidId: string; bossName: string; xp: number };
      }
    | {
        type: "quest_completed";
        data: { questId: string; xp: number; trophies: NotifiedTrophyDto[] };
      }
    | { type: "achievement"; data: { trophy: NotifiedTrophyDto } }
    | {
        /** Invitation dans une équipe ; `teamName` : équipe qui invite. */
        type: "team_invitation";
        data: { invitationId: string; teamName: string };
      }
    | {
        /** Duel proposé à mon équipe ; `teamName` : équipe qui défie. */
        type: "duel_received";
        data: { duelId: string; teamName: string };
      }
    | {
        /** Sélection pour un duel ; `teamName` : équipe adverse. */
        type: "duel_selected";
        data: { duelId: string; teamName: string };
      }
    | { type: "duel_closed"; data: { duelId: string } }
    | {
        /** Récompense cosmétique débloquée (#168) ; nom figé à l'envoi. */
        type: "reward_unlocked";
        data: { reward: { id: string; name: string } };
      }
  );

/**
 * Notification reçue : un suivi ou un événement de jeu (défi collectif, défi du jour,
 * trophée, équipe, duel).
 */
export type NotificationDto = FollowNotificationDto | GameNotificationDto;

export interface NotificationInboxDto {
  notifications: NotificationDto[];
  /** Total des non lues (pastille de la cloche), au-delà de la page renvoyée. */
  unreadCount: number;
}

export class NotificationsApi extends MessagesApi {
  /** Mes notifications (la plus récente en premier) et le total des non lues. */
  async getNotifications(limit?: number): Promise<NotificationInboxDto> {
    const query = limit === undefined ? "" : `?limit=${limit}`;
    const res = await this.authorizedFetch(`/api/notifications${query}`, {
      method: "GET",
    });
    const data = (await res.json()) as Partial<NotificationInboxDto>;
    return {
      notifications: data.notifications ?? [],
      unreadCount: data.unreadCount ?? 0,
    };
  }

  /**
   * Marque mes notifications lues (ou non lues) ; toutes si `ids` est absent.
   * Renvoie le nouveau total de non lues.
   */
  async setNotificationsRead(
    ids: string[] | undefined,
    read: boolean,
  ): Promise<number> {
    const res = await this.authorizedFetch("/api/notifications/read-state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ids === undefined ? { read } : { ids, read }),
    });
    const data = (await res.json()) as { unreadCount?: number };
    return data.unreadCount ?? 0;
  }

  async pushPreferences(
    changes?: Partial<import("../androidPush").PushPreferences>,
  ): Promise<import("../androidPush").PushPreferences> {
    const res = await this.authorizedFetch(
      "/api/push/preferences",
      changes
        ? {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(changes),
          }
        : {},
    );
    return res.json();
  }

  async associatePush(
    installationId: string,
    input: {
      token: string;
      secret: string;
      channels: import("../androidPush").PushCategory[];
      bindingId: string | null;
      nextBindingId: string;
    },
    signal?: AbortSignal,
  ): Promise<{ bindingId: string }> {
    const deadline = AbortSignal.timeout(10_000);
    const res = await this.authorizedFetch(
      `/api/push/installations/${encodeURIComponent(installationId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      },
    );
    return res.json();
  }

  async revokePush(
    installationId: string,
    secret: string,
    bindingId: string,
    replacementId: string,
  ): Promise<void> {
    const res = await fetch(
      `${this.baseUrl}/api/push/installations/${encodeURIComponent(installationId)}/revoke`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret, bindingId, replacementId }),
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) throw await this.toError(res);
  }

  async pushTarget(eventId: string, signal: AbortSignal): Promise<unknown> {
    const res = await this.authorizedFetch(
      `/api/push/events/${encodeURIComponent(eventId)}/target`,
      { signal },
    );
    return res.json();
  }
}
