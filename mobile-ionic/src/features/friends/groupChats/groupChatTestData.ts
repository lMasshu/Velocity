import type {
  GroupChatDetailsDto,
  GroupChatPlayerDto,
  GroupChatSummaryDto,
} from "../../../services/groupChatsDto";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import { TEST_PLAYER } from "../../../test/authTestUtils";

/*
 * Données des tests de la messagerie de groupe. Le lecteur est `TEST_PLAYER` (authTestUtils).
 */

/** Espace insécable, construite sans séquence d'échappement dans le source. */
export const NBSP = String.fromCharCode(0xa0);

export const ME: GroupChatPlayerDto = {
  id: TEST_PLAYER.id,
  username: TEST_PLAYER.username,
  avatarUrl: null,
  equippedFrame: null,
};

export const LEA: GroupChatPlayerDto = {
  id: "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71",
  username: "Lea",
  avatarUrl: null,
  equippedFrame: null,
};

export const HUGO: GroupChatPlayerDto = {
  id: "2d0f9a3b-7c4e-4d2f-8a8b-3e6c9f1d4b82",
  username: "Hugo",
  avatarUrl: "/uploads/avatars/hugo.webp",
  equippedFrame: null,
};

export const ELOISE: GroupChatPlayerDto = {
  id: "3e1a0b4c-8d5f-4e3a-9b9c-4f7d0a2e5c93",
  username: "Éloïse",
  avatarUrl: null,
  equippedFrame: null,
};

export const SAM: GroupChatPlayerDto = {
  id: "4f2b1c5d-9e6a-4f4b-8cad-5a8e1b3f6da4",
  username: "Sam",
  avatarUrl: null,
  equippedFrame: null,
};

export const GROUP_ID = "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39";
export const OTHER_GROUP_ID = "5a3c2d6e-0f7b-4a5c-9dbe-6b9f2c4a7eb5";

/** Ami réciproque complet, tel que le renvoie `GET /api/friends/mutual`. */
export function mutualFriend(player: GroupChatPlayerDto): TeamPlayerDto {
  return {
    id: player.id,
    username: player.username,
    avatarUrl: player.avatarUrl,
    level: 4,
    experience: 1200,
    createdAt: "2026-01-10T08:00:00.000Z",
    practicedSport: null,
    accountVisibility: "public",
  };
}

/** Amis réciproques nommés « Ami 01 », « Ami 02 »… pour atteindre les bornes du choix. */
export function numberedFriends(count: number): TeamPlayerDto[] {
  return Array.from({ length: count }, (_, index) => {
    const rank = String(index + 1).padStart(2, "0");
    return mutualFriend({
      id: `00000000-0000-4000-8000-0000000000${rank}`,
      username: `Ami ${rank}`,
      avatarUrl: null,
      equippedFrame: null,
    });
  });
}

export function groupSummary(
  overrides: Partial<GroupChatSummaryDto> = {},
): GroupChatSummaryDto {
  return {
    id: GROUP_ID,
    name: "Sortie du dimanche",
    memberCount: 4,
    members: [HUGO, LEA, SAM],
    lastMessage: {
      id: "m-1",
      type: "text",
      sender: LEA,
      text: "Départ du parc à 9 h",
      target: null,
      createdAt: "2026-12-06T08:12:31.402Z",
      editedAt: null,
      deleted: false,
      replyTo: null,
    },
    unreadCount: 2,
    ...overrides,
  };
}

export function groupDetails(
  overrides: Partial<GroupChatDetailsDto> = {},
): GroupChatDetailsDto {
  return {
    id: GROUP_ID,
    name: "Sortie du dimanche",
    createdAt: "2026-12-06T08:00:00.000Z",
    members: [
      {
        player: mutualFriend(ME),
        joinedAt: "2026-12-06T08:00:00.000Z",
        isMe: true,
      },
    ],
    ...overrides,
  };
}

/** Promesse résolue ou rejetée à la main, pour observer l'état pendant une requête. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
