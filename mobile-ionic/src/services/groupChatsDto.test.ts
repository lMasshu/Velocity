import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GROUP_CHAT_API_ERRORS,
  GROUP_CHAT_MAX_INITIAL_FRIENDS,
  GROUP_CHAT_MAX_MEMBERS,
  isGroupChatId,
  normalizeGroupChatMessageText,
  normalizeGroupChatName,
  toGroupChatDetails,
  toGroupChatMessage,
  toGroupChatMessagePage,
  toGroupChatPlayer,
  toGroupChatSummary,
  toMessageUnreadCounts,
} from "./groupChatsDto";

/* Exemples du contrat (docs/api-reference.md, « Discussions de groupe »). */

const CONTRACT_PATH = path.resolve(__dirname, "../../../docs/api-reference.md");

const GROUP_ID = "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39";

const LEA_REF = {
  id: "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71",
  username: "Lea",
  avatarUrl:
    "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000",
  equippedFrame: null,
};
const MAX_REF = {
  id: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
  username: "Max",
  avatarUrl: null,
  equippedFrame: null,
};
const ZOE_REF = {
  id: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
  username: "Zoe",
  avatarUrl: null,
  equippedFrame: null,
};
const SAM_REF = {
  id: "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8",
  username: "Sam",
  avatarUrl: null,
  equippedFrame: null,
};

// Joueurs complets : `toTeamPlayer` ne recopie le cadre que s'il est renseigné.
const HUGO = {
  id: "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d",
  username: "Hugo",
  level: 5,
  experience: 4120,
  createdAt: "2026-10-02T17:40:00.000Z",
  avatarUrl: null,
  practicedSport: null,
  accountVisibility: "public",
};
const LEA = {
  ...without(LEA_REF, "equippedFrame"),
  level: 8,
  experience: 7250,
  createdAt: "2026-09-14T08:12:45.000Z",
  practicedSport: "run",
  accountVisibility: "public",
};
const MAX = {
  ...without(MAX_REF, "equippedFrame"),
  level: 2,
  experience: 1500,
  createdAt: "2026-11-20T12:00:00.000Z",
  practicedSport: null,
  accountVisibility: "public",
};
const ZOE = {
  ...without(ZOE_REF, "equippedFrame"),
  level: 6,
  experience: 5600,
  createdAt: "2026-10-20T06:55:13.000Z",
  practicedSport: "trail",
  accountVisibility: "private",
};

const CREATED = {
  id: "2a4c6e8f-0b2d-4f6a-8b0c-2d4e6f8a0b3c",
  type: "created",
  sender: LEA_REF,
  target: null,
  text: "Sortie du dimanche",
  createdAt: "2026-12-04T18:02:11.204Z",
};
const MEMBER_LEFT = {
  id: "6c8e0a2b-4d6f-4b8a-9c1e-3f5a7c9e1b4d",
  type: "member_left",
  sender: SAM_REF,
  target: null,
  text: null,
  createdAt: "2026-12-04T19:30:00.517Z",
};
const MEMBER_ADDED = {
  id: "4b6d8f0a-2c4e-4a6b-8d0f-1a3c5e7a9b2d",
  type: "member_added",
  sender: LEA_REF,
  target: MAX_REF,
  text: null,
  createdAt: "2026-12-05T07:45:12.880Z",
};
const RENAMED = {
  id: "7d9f1b3c-5e7a-4c9b-a1d3-5f7b9d1f3a5e",
  type: "renamed",
  sender: ZOE_REF,
  target: null,
  text: "Sortie du dimanche matin",
  createdAt: "2026-12-05T20:01:44.093Z",
};
const LEA_TEXT = {
  id: "8e2f4a6c-1b3d-4f5e-a7c9-0d2b4f6a8c1e",
  type: "text",
  sender: LEA_REF,
  target: null,
  text: "Rendez-vous devant la mairie.",
  createdAt: "2026-12-06T08:12:31.402Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};
const MAX_TEXT = {
  id: "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d",
  type: "text",
  sender: MAX_REF,
  target: null,
  text: "Je serai là.",
  createdAt: "2026-12-06T08:14:02.716Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};

/** Le groupe vu par Hugo dans sa liste. */
const SUMMARY = {
  id: GROUP_ID,
  name: "Sortie du dimanche matin",
  memberCount: 4,
  members: [LEA_REF, MAX_REF, ZOE_REF],
  lastMessage: MAX_TEXT,
  unreadCount: 2,
};

/** Le détail du groupe vu par Hugo : lui en tête, puis par pseudo. */
const DETAILS = {
  id: GROUP_ID,
  name: "Sortie du dimanche matin",
  createdAt: "2026-12-04T18:02:11.204Z",
  members: [
    { player: HUGO, joinedAt: "2026-12-04T18:02:11.204Z", isMe: true },
    { player: LEA, joinedAt: "2026-12-04T18:02:11.204Z", isMe: false },
    { player: MAX, joinedAt: "2026-12-05T07:45:12.880Z", isMe: false },
    { player: ZOE, joinedAt: "2026-12-04T18:02:11.204Z", isMe: false },
  ],
};

const LATEST_PAGE = {
  messages: [MEMBER_ADDED, RENAMED, LEA_TEXT, MAX_TEXT],
  nextCursor: MEMBER_ADDED.id,
};
const OLDER_PAGE = { messages: [CREATED, MEMBER_LEFT], nextCursor: null };

/** Copie de `value` sans le champ `key`. */
function without(value: Record<string, unknown>, key: string) {
  return Object.fromEntries(
    Object.entries(value).filter(([name]) => name !== key),
  );
}

describe("joueur réduit", () => {
  it("recopie les champs du contrat, et seulement eux", () => {
    expect(
      toGroupChatPlayer({ ...LEA_REF, level: 8, email: "lea@example.com" }),
    ).toEqual(LEA_REF);
  });

  it("une photo absente vaut null", () => {
    expect(toGroupChatPlayer(without(MAX_REF, "avatarUrl"))).toEqual(MAX_REF);
  });

  it("recopie le cadre équipé, et vaut null face à une API qui ne le renvoie pas", () => {
    expect(
      toGroupChatPlayer({ ...LEA_REF, equippedFrame: "frame-laurel" }),
    ).toEqual({ ...LEA_REF, equippedFrame: "frame-laurel" });
    expect(toGroupChatPlayer(without(MAX_REF, "equippedFrame"))).toEqual(
      MAX_REF,
    );
  });

  it.each<[string, unknown]>([
    ["sans identifiant", without(LEA_REF, "id")],
    ["au pseudo vide", { ...LEA_REF, username: " " }],
    ["au pseudo en nombre", { ...LEA_REF, username: 7 }],
    ["à la photo illisible", { ...LEA_REF, avatarUrl: 42 }],
    ["au cadre illisible", { ...LEA_REF, equippedFrame: 3 }],
    ["qui n'est pas un objet", "Lea"],
    ["qui est une liste", [LEA_REF]],
    ["absent", null],
  ])("écarte un joueur %s", (_cas, value) => {
    expect(toGroupChatPlayer(value)).toBeNull();
  });
});

describe("messages et événements", () => {
  it.each<[string, Record<string, unknown>]>([
    ["la création", CREATED],
    ["un départ", MEMBER_LEFT],
    ["un ajout", MEMBER_ADDED],
    ["un renommage", RENAMED],
    ["un message de Lea", LEA_TEXT],
    ["un message de Max", MAX_TEXT],
  ])("lit %s de l'exemple du contrat", (_cas, message) => {
    expect(toGroupChatMessage(message)).toEqual(message);
  });

  it("ramène à null les champs sans objet pour le type", () => {
    expect(toGroupChatMessage({ ...LEA_TEXT, target: MAX_REF })).toEqual(
      LEA_TEXT,
    );
    expect(toGroupChatMessage({ ...CREATED, target: ZOE_REF })).toEqual(
      CREATED,
    );
    expect(toGroupChatMessage({ ...MEMBER_ADDED, text: "Max" })).toEqual(
      MEMBER_ADDED,
    );
    expect(
      toGroupChatMessage({
        ...MEMBER_LEFT,
        text: "Au revoir",
        target: MAX_REF,
      }),
    ).toEqual(MEMBER_LEFT);
  });

  it("ne recopie aucun champ hors contrat", () => {
    const message = toGroupChatMessage({
      ...MEMBER_ADDED,
      position: "42",
      groupId: GROUP_ID,
      senderId: LEA_REF.id,
      clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
      sender: { ...LEA_REF, email: "lea@example.com" },
      target: { ...MAX_REF, accountVisibility: "public" },
    });

    expect(message).toEqual(MEMBER_ADDED);
    expect(JSON.stringify(message)).not.toMatch(
      /position|groupId|senderId|clientMessageId|email|accountVisibility/,
    );
  });

  it.each<[string, unknown]>([
    ["un type inconnu (API plus récente)", { ...LEA_TEXT, type: "poll" }],
    ["un type en nombre", { ...LEA_TEXT, type: 1 }],
    ["sans type", without(LEA_TEXT, "type")],
    ["un message sans texte", { ...LEA_TEXT, text: null }],
    ["un message vide", { ...LEA_TEXT, text: "   " }],
    ["un message en nombre", { ...LEA_TEXT, text: 12 }],
    ["une création sans champ text", without(CREATED, "text")],
    ["une création au nom vide", { ...CREATED, text: "  " }],
    ["un renommage sans nom", { ...RENAMED, text: null }],
    ["un ajout sans joueur ajouté", { ...MEMBER_ADDED, target: null }],
    [
      "un ajout au joueur illisible",
      { ...MEMBER_ADDED, target: { id: MAX_REF.id } },
    ],
    ["un auteur illisible", { ...LEA_TEXT, sender: { username: "Lea" } }],
    ["sans auteur", without(MEMBER_LEFT, "sender")],
    ["une date illisible", { ...LEA_TEXT, createdAt: "hier" }],
    ["une date impossible", { ...LEA_TEXT, createdAt: "2026-13-45" }],
    ["sans date", without(LEA_TEXT, "createdAt")],
    ["sans identifiant", without(LEA_TEXT, "id")],
    ["une valeur qui n'est pas un objet", "Je serai là."],
  ])("refuse %s", (_cas, value) => {
    expect(toGroupChatMessage(value)).toBeNull();
  });
});

describe("liste des groupes", () => {
  it("lit l'exemple du contrat", () => {
    expect(toGroupChatSummary(SUMMARY)).toEqual(SUMMARY);
  });

  it("accepte un groupe sans nom, créé sans nom", () => {
    const nameless = {
      ...SUMMARY,
      name: null,
      lastMessage: { ...CREATED, text: null },
    };

    expect(toGroupChatSummary(nameless)).toEqual(nameless);
    expect(toGroupChatSummary({ ...SUMMARY, name: "  " })).toBeNull();
    expect(toGroupChatSummary(without(SUMMARY, "name"))).toBeNull();
  });

  it("écarte un membre illisible de l'aperçu sans perdre le groupe", () => {
    const summary = toGroupChatSummary({
      ...SUMMARY,
      members: [...SUMMARY.members, { id: "x" }, null, "Sam"],
    });

    expect(summary?.members).toEqual(SUMMARY.members);
  });

  it.each<[string, unknown]>([
    ["absent", null],
    ["d'un type inconnu (API plus récente)", { ...MAX_TEXT, type: "poll" }],
    ["illisible", { ...MAX_TEXT, sender: null }],
    ["manquant", undefined],
  ])(
    "garde le groupe quand son dernier message est %s",
    (_cas, lastMessage) => {
      expect(toGroupChatSummary({ ...SUMMARY, lastMessage })).toEqual({
        ...SUMMARY,
        lastMessage: null,
      });
    },
  );

  it("garde un événement comme dernier message", () => {
    expect(
      toGroupChatSummary({ ...SUMMARY, lastMessage: MEMBER_ADDED }),
    ).toEqual({ ...SUMMARY, lastMessage: MEMBER_ADDED });
  });

  it.each<[string, unknown]>([
    ["aucun membre visible, pas même moi", { ...SUMMARY, memberCount: 0 }],
    ["un nombre de membres négatif", { ...SUMMARY, memberCount: -1 }],
    ["un nombre de membres en texte", { ...SUMMARY, memberCount: "4" }],
    ["un nombre de membres décimal", { ...SUMMARY, memberCount: 1.5 }],
    ["des non-lus négatifs", { ...SUMMARY, unreadCount: -1 }],
    ["des non-lus en texte", { ...SUMMARY, unreadCount: "2" }],
    ["sans non-lus", without(SUMMARY, "unreadCount")],
    ["un aperçu qui n'est pas une liste", { ...SUMMARY, members: {} }],
    ["sans aperçu des membres", without(SUMMARY, "members")],
    ["un nom vide", { ...SUMMARY, name: "" }],
    ["sans identifiant", without(SUMMARY, "id")],
  ])("refuse un groupe avec %s", (_cas, value) => {
    expect(toGroupChatSummary(value)).toBeNull();
  });
});

describe("détail d'un groupe", () => {
  it("lit l'exemple du contrat, moi en tête", () => {
    expect(toGroupChatDetails(DETAILS)).toEqual(DETAILS);
  });

  it("accepte un groupe sans nom", () => {
    expect(toGroupChatDetails({ ...DETAILS, name: null })).toEqual({
      ...DETAILS,
      name: null,
    });
  });

  it("écarte un membre illisible sans perdre le groupe", () => {
    const [, lea] = DETAILS.members;
    const details = toGroupChatDetails({
      ...DETAILS,
      members: [
        ...DETAILS.members,
        { ...lea, player: { ...LEA, accountVisibility: "friends" } },
        { ...lea, joinedAt: "jamais" },
        { ...lea, isMe: "non" },
        { joinedAt: lea.joinedAt, isMe: false },
        null,
      ],
    });

    expect(details?.members).toEqual(DETAILS.members);
  });

  it("ne recopie aucun champ hors contrat", () => {
    const details = toGroupChatDetails({
      ...DETAILS,
      clientGroupId: "c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65",
      createdBy: LEA_REF.id,
      members: DETAILS.members.map((member) => ({
        ...member,
        addedBy: LEA_REF.id,
        player: { ...member.player, email: "membre@example.com" },
      })),
    });

    expect(details).toEqual(DETAILS);
    expect(JSON.stringify(details)).not.toMatch(
      /clientGroupId|createdBy|addedBy|email/,
    );
  });

  it.each<[string, unknown]>([
    ["une date de création illisible", { ...DETAILS, createdAt: "hier" }],
    ["sans date de création", without(DETAILS, "createdAt")],
    ["un nom vide", { ...DETAILS, name: " " }],
    ["des membres qui ne sont pas une liste", { ...DETAILS, members: null }],
    ["sans membres", without(DETAILS, "members")],
    ["une valeur qui n'est pas un objet", [DETAILS]],
  ])("refuse un détail avec %s", (_cas, value) => {
    expect(toGroupChatDetails(value)).toBeNull();
  });
});

describe("page de messages", () => {
  it("lit les deux pages de l'exemple du contrat", () => {
    expect(toGroupChatMessagePage(LATEST_PAGE)).toEqual(LATEST_PAGE);
    expect(toGroupChatMessagePage(OLDER_PAGE)).toEqual(OLDER_PAGE);
  });

  it("garde l'ordre de l'API, même quand les dates ne croissent pas", () => {
    const simultaneous = {
      ...MAX_TEXT,
      createdAt: "2026-12-06T08:14:02.715Z",
      id: "0b2d4f6a-8c0e-4a2c-9e4a-6c8e0a2c4e6a",
    };
    const page = { messages: [MAX_TEXT, simultaneous], nextCursor: null };

    expect(toGroupChatMessagePage(page)?.messages).toEqual([
      MAX_TEXT,
      simultaneous,
    ]);
  });

  it("écarte les messages illisibles ou d'un type inconnu sans perdre la page", () => {
    const page = toGroupChatMessagePage({
      ...LATEST_PAGE,
      messages: [
        { ...MEMBER_ADDED, type: "member_removed" },
        MEMBER_ADDED,
        { ...RENAMED, text: null },
        RENAMED,
        null,
        LEA_TEXT,
        MAX_TEXT,
      ],
    });

    expect(page).toEqual(LATEST_PAGE);
  });

  it.each<[string, unknown]>([
    ["des messages qui ne sont pas une liste", { ...OLDER_PAGE, messages: {} }],
    ["sans messages", without(OLDER_PAGE, "messages")],
    ["un repère en nombre", { ...LATEST_PAGE, nextCursor: 3 }],
    ["un repère vide", { ...LATEST_PAGE, nextCursor: "" }],
    ["sans repère", without(LATEST_PAGE, "nextCursor")],
    ["une valeur qui n'est pas un objet", LATEST_PAGE.messages],
  ])("refuse une page avec %s", (_cas, value) => {
    expect(toGroupChatMessagePage(value)).toBeNull();
  });
});

describe("compteurs de non-lus", () => {
  it("lit les non-lus 1 à 1 et ceux des groupes", () => {
    expect(
      toMessageUnreadCounts({ unreadCount: 1, groupUnreadCount: 2 }),
    ).toEqual({ unreadCount: 1, groupUnreadCount: 2 });
  });

  it("compte 0 non-lu de groupe face à une API antérieure aux groupes", () => {
    expect(toMessageUnreadCounts({ unreadCount: 3 })).toEqual({
      unreadCount: 3,
      groupUnreadCount: 0,
    });
    expect(
      toMessageUnreadCounts({ unreadCount: 3, groupUnreadCount: null }),
    ).toEqual({ unreadCount: 3, groupUnreadCount: 0 });
  });

  it.each<[string, unknown]>([
    [
      "des non-lus de groupe en texte",
      { unreadCount: 1, groupUnreadCount: "2" },
    ],
    [
      "des non-lus de groupe négatifs",
      { unreadCount: 1, groupUnreadCount: -1 },
    ],
    [
      "des non-lus de groupe décimaux",
      { unreadCount: 1, groupUnreadCount: 1.5 },
    ],
    [
      "des non-lus de groupe booléens",
      { unreadCount: 1, groupUnreadCount: true },
    ],
    ["sans non-lus 1 à 1", { groupUnreadCount: 2 }],
    ["des non-lus 1 à 1 en texte", { unreadCount: "1", groupUnreadCount: 2 }],
    ["des non-lus 1 à 1 infinis", { unreadCount: Infinity }],
    ["une liste", [1, 2]],
    ["une valeur absente", null],
  ])("refuse une réponse avec %s", (_cas, value) => {
    expect(toMessageUnreadCounts(value)).toBeNull();
  });
});

describe("saisies", () => {
  const TAB = String.fromCharCode(9);
  const CR = String.fromCharCode(13);
  const NUL = String.fromCharCode(0);
  const DEL = String.fromCharCode(0x7f);
  /** NEL (U+0085) : caractère de contrôle C1. */
  const NEL = String.fromCharCode(0x85);
  /** Espace insécable (U+00A0), retirée des bords comme par l'API. */
  const NBSP = String.fromCharCode(0xa0);
  /** Première moitié d'une émoticône, seule. */
  const LONE_SURROGATE = String.fromCharCode(0xd83c);

  it("prépare le nom comme l'API : bords retirés, tabulations remplacées par des espaces", () => {
    expect(normalizeGroupChatName("  Sortie du dimanche  ")).toBe(
      "Sortie du dimanche",
    );
    expect(normalizeGroupChatName(`${NBSP}Sortie${TAB}du dimanche${TAB}`)).toBe(
      "Sortie du dimanche",
    );
    expect(normalizeGroupChatName("   ")).toBeNull();
    expect(normalizeGroupChatName(TAB)).toBeNull();
  });

  it("compte le nom en caractères, une émoticône pour un", () => {
    expect(normalizeGroupChatName("a".repeat(60))).toBe("a".repeat(60));
    expect(normalizeGroupChatName("a".repeat(61))).toBeNull();
    expect(normalizeGroupChatName("🏃".repeat(60))).toBe("🏃".repeat(60));
    expect(normalizeGroupChatName("🏃".repeat(61))).toBeNull();
  });

  it.each<[string, string]>([
    ["un saut de ligne", "Sortie\ndu dimanche"],
    ["un retour chariot", `Sortie${CR}du dimanche`],
    ["un caractère nul", `Sortie${NUL}`],
    ["DEL", `Sortie${DEL}du dimanche`],
    ["un contrôle C1", `Sortie${NEL}du dimanche`],
    ["une demi-paire isolée", `Sortie ${LONE_SURROGATE}`],
  ])("refuse un nom avec %s", (_cas, raw) => {
    expect(normalizeGroupChatName(raw)).toBeNull();
  });

  it("prépare le message comme l'API : bords retirés, sauts de ligne gardés", () => {
    expect(
      normalizeGroupChatMessageText("\n  Je serai là.\n\nÀ dimanche  \n"),
    ).toBe("Je serai là.\n\nÀ dimanche");
    expect(normalizeGroupChatMessageText(`Départ${TAB}8 h`)).toBe("Départ 8 h");
    expect(
      normalizeGroupChatMessageText(`Ligne 1${CR}\nLigne 2${CR}Ligne 3`),
    ).toBe("Ligne 1\nLigne 2\nLigne 3");
    expect(normalizeGroupChatMessageText(" \n ")).toBeNull();
  });

  it("compte le message en caractères, une émoticône pour un", () => {
    expect(normalizeGroupChatMessageText("a".repeat(2000))).toBe(
      "a".repeat(2000),
    );
    expect(normalizeGroupChatMessageText("a".repeat(2001))).toBeNull();
    expect(normalizeGroupChatMessageText("🏃".repeat(2000))).toBe(
      "🏃".repeat(2000),
    );
    expect(normalizeGroupChatMessageText("🏃".repeat(2001))).toBeNull();
  });

  it.each<[string, string]>([
    ["un caractère nul", `Je serai là.${NUL}`],
    ["DEL", `Je serai${DEL} là.`],
    ["un contrôle C1", `Je serai${NEL} là.`],
    ["une demi-paire isolée", `Je serai là ${LONE_SURROGATE}`],
  ])("refuse un message avec %s", (_cas, raw) => {
    expect(normalizeGroupChatMessageText(raw)).toBeNull();
  });

  it("donne un texte stable : le préparer de nouveau ne change rien", () => {
    const raw = `  Départ${TAB}8 h${CR}\nDevant la mairie  `;
    const text = normalizeGroupChatMessageText(raw);

    expect(text).not.toBeNull();
    expect(normalizeGroupChatMessageText(text ?? "")).toBe(text);
    expect(normalizeGroupChatName(`${TAB}Sortie${TAB}`)).toBe(
      normalizeGroupChatName("Sortie"),
    );
  });

  it("garde les bornes du contrat", () => {
    expect(GROUP_CHAT_MAX_MEMBERS).toBe(25);
    expect(GROUP_CHAT_MAX_INITIAL_FRIENDS).toBe(24);
  });
});

describe("identifiant de groupe", () => {
  it("accepte un UUID, quelle que soit sa casse", () => {
    expect(isGroupChatId(GROUP_ID)).toBe(true);
    expect(isGroupChatId(GROUP_ID.toUpperCase())).toBe(true);
  });

  it.each<[string, unknown]>([
    ["vide", ""],
    ["qui sort du chemin", "../infos"],
    ["suivi d'autre chose", `${GROUP_ID}/infos`],
    ["sans tirets", GROUP_ID.replaceAll("-", "")],
    ["en nombre", 42],
    ["absent", undefined],
  ])("refuse un identifiant %s", (_cas, value) => {
    expect(isGroupChatId(value)).toBe(false);
  });
});

describe("messages d'erreur de l'API", () => {
  it("reprennent à la lettre la table du contrat", () => {
    const contract = fs.readFileSync(CONTRACT_PATH, "utf8");

    for (const message of Object.values(GROUP_CHAT_API_ERRORS)) {
      expect(contract).toContain(`| ${message} |`);
    }
  });
});

describe("réponses, modification et suppression d’un message de groupe", () => {
  const QUOTE = {
    id: MAX_TEXT.id,
    sender: MAX_REF,
    text: "Je serai là.",
    state: "visible",
  };
  const REPLY = {
    ...LEA_TEXT,
    editedAt: "2026-12-06T08:15:00.000Z",
    replyTo: QUOTE,
  };
  /** Citation d'un message écrit lu, `undefined` s'il est illisible ou un événement. */
  const quoteOf = (value: unknown) => {
    const parsed = toGroupChatMessage(value);
    return parsed?.type === "text" ? parsed.replyTo : undefined;
  };

  it("lit un message d’une API antérieure sans les nouveaux champs", () => {
    const legacy: Record<string, unknown> = { ...LEA_TEXT };
    delete legacy.editedAt;
    delete legacy.deleted;
    delete legacy.replyTo;

    expect(toGroupChatMessage(legacy)).toEqual(LEA_TEXT);
  });

  it("lit une réponse modifiée et un message supprimé", () => {
    expect(toGroupChatMessage(REPLY)).toEqual(REPLY);
    expect(
      toGroupChatMessage({
        ...LEA_TEXT,
        text: "Message supprimé",
        deleted: true,
      }),
    ).toEqual({ ...LEA_TEXT, text: "Message supprimé", deleted: true });
  });

  it("ne garde ni auteur ni texte d’une citation indisponible, ni texte d’une supprimée", () => {
    expect(
      quoteOf({
        ...REPLY,
        replyTo: { ...QUOTE, state: "unavailable" },
      }),
    ).toEqual({
      id: MAX_TEXT.id,
      sender: null,
      text: null,
      state: "unavailable",
    });
    expect(
      quoteOf({
        ...REPLY,
        replyTo: { ...QUOTE, state: "deleted" },
      }),
    ).toEqual({
      id: MAX_TEXT.id,
      sender: MAX_REF,
      text: null,
      state: "deleted",
    });
  });

  it("ignore ces champs sur un événement", () => {
    expect(
      toGroupChatMessage({
        ...RENAMED,
        editedAt: null,
        deleted: false,
        replyTo: null,
      }),
    ).toEqual(RENAMED);
  });

  it.each<[string, Record<string, unknown>]>([
    ["une date de modification illisible", { editedAt: "hier" }],
    ["une suppression qui n’est pas booléenne", { deleted: "oui" }],
    ["une citation qui n’est pas un objet", { replyTo: MAX_TEXT.id }],
    ["une citation d’état inconnu", { replyTo: { ...QUOTE, state: "hidden" } }],
    ["une citation visible sans texte", { replyTo: { ...QUOTE, text: null } }],
    [
      "une citation visible sans auteur",
      { replyTo: { ...QUOTE, sender: null } },
    ],
    [
      "une citation à l’auteur illisible",
      { replyTo: { ...QUOTE, sender: { id: 3 } } },
    ],
  ])("écarte un message avec %s", (_, change) => {
    expect(toGroupChatMessage({ ...REPLY, ...change })).toBeNull();
  });
});
