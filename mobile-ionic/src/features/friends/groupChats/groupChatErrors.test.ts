import { describe, expect, it } from "vitest";
import { ApiError } from "../../../services/apiClient";
import { GROUP_CHAT_API_ERRORS } from "../../../services/groupChatsDto";
import {
  GROUP_CHAT_CREATION_ERRORS,
  GROUP_CHAT_RATE_LIMIT_MESSAGE,
  groupChatErrorMessage,
  isGroupChatRefusal,
} from "./groupChatErrors";

const TEXTS = GROUP_CHAT_CREATION_ERRORS;

describe("erreurs des discussions de groupe", () => {
  it("reformule chaque refus de l'API au tutoiement", () => {
    const cases: [number, string, string][] = [
      [
        404,
        GROUP_CHAT_API_ERRORS.groupNotFound,
        "Cette discussion n’est plus disponible.",
      ],
      [
        404,
        GROUP_CHAT_API_ERRORS.playerNotFound,
        "Un des amis choisis n’est plus disponible. Vérifie ta sélection.",
      ],
      [
        403,
        GROUP_CHAT_API_ERRORS.notMutualFriend,
        "Un des amis choisis n’est plus un ami réciproque. Vérifie ta sélection.",
      ],
      [
        409,
        GROUP_CHAT_API_ERRORS.creationConflict,
        "Ce groupe a déjà été créé : retrouve-le dans tes groupes.",
      ],
      [
        409,
        GROUP_CHAT_API_ERRORS.creatorGroupLimit,
        "Tu fais déjà partie de 100 groupes. Quittes-en un pour en créer un autre.",
      ],
      [
        409,
        GROUP_CHAT_API_ERRORS.memberGroupLimit,
        "Un des amis choisis fait déjà partie de 100 groupes.",
      ],
      [
        409,
        GROUP_CHAT_API_ERRORS.groupFull,
        "Ce groupe est complet : 25 membres au plus.",
      ],
      [
        409,
        GROUP_CHAT_API_ERRORS.messageConflict,
        "Ce message ne peut pas être envoyé. Modifie-le puis réessaie.",
      ],
    ];

    for (const [status, message, text] of cases) {
      expect(groupChatErrorMessage(new ApiError(message, status), TEXTS)).toBe(
        text,
      );
    }
  });

  it("affiche le texte de l'action pour une saisie refusée", () => {
    const refusal = new ApiError(
      "Choisis un nom de 1 à 60 caractères et de 2 à 24 amis.",
      400,
    );

    expect(groupChatErrorMessage(refusal, TEXTS)).toBe(
      "Choisis un nom de 1 à 60 caractères et de 2 à 24 amis.",
    );
  });

  it("remplace le corps anglais du limiteur par un texte français", () => {
    const limited = new ApiError("Rate limit exceeded, retry in 1 minute", 429);

    expect(groupChatErrorMessage(limited, TEXTS)).toBe(
      GROUP_CHAT_RATE_LIMIT_MESSAGE,
    );
  });

  it("se replie sur le texte de l'action pour une panne ou un refus inconnu", () => {
    expect(groupChatErrorMessage(new TypeError("Failed to fetch"), TEXTS)).toBe(
      "Impossible de créer le groupe. Réessaie.",
    );
    expect(
      groupChatErrorMessage(new ApiError("Service Unavailable", 503), TEXTS),
    ).toBe(TEXTS.fallback);
    // Même statut qu'un refus connu, autre message : une version plus récente de l'API.
    expect(
      groupChatErrorMessage(new ApiError("Autre conflit.", 409), TEXTS),
    ).toBe(TEXTS.fallback);
    // Le repère de lecture ignore ce refus : il n'a pas de texte propre.
    expect(
      groupChatErrorMessage(
        new ApiError(GROUP_CHAT_API_ERRORS.messageNotFound, 404),
        TEXTS,
      ),
    ).toBe(TEXTS.fallback);
  });

  it("reconnaît un refus précis par son statut et son message", () => {
    const conflict = new ApiError(GROUP_CHAT_API_ERRORS.creationConflict, 409);

    expect(isGroupChatRefusal(conflict, "creationConflict")).toBe(true);
    expect(isGroupChatRefusal(conflict, "groupFull")).toBe(false);
    expect(
      isGroupChatRefusal(
        new ApiError(GROUP_CHAT_API_ERRORS.creationConflict, 400),
        "creationConflict",
      ),
    ).toBe(false);
    expect(
      isGroupChatRefusal(new Error("Discussion introuvable."), "groupNotFound"),
    ).toBe(false);
  });
});
