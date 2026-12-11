import { describe, expect, it } from "vitest";
import { ApiError } from "../../services/apiClient";
import {
  TEAM_RATE_LIMIT_MESSAGE,
  teamErrorCode,
  teamErrorMessage,
} from "./teamErrors";

const FALLBACK = "Impossible de rejoindre l’équipe. Réessaie.";

describe("refus des équipes et des duels", () => {
  it("affiche tel quel un refus du contrat, avec ou sans code", () => {
    expect(
      teamErrorMessage(
        new ApiError(
          "Tu fais déjà partie d’une équipe.",
          409,
          "ALREADY_IN_TEAM",
        ),
        FALLBACK,
      ),
    ).toBe("Tu fais déjà partie d’une équipe.");
    expect(
      teamErrorMessage(new ApiError("Invitation introuvable.", 404), FALLBACK),
    ).toBe("Invitation introuvable.");
    expect(
      teamErrorMessage(
        new ApiError("La recherche doit contenir de 2 à 40 caractères.", 400),
        FALLBACK,
      ),
    ).toBe("La recherche doit contenir de 2 à 40 caractères.");
  });

  it("affiche la sanction d'un compte banni ou suspendu", () => {
    expect(
      teamErrorMessage(
        new ApiError("Ton compte est suspendu.", 403, "ACCOUNT_SUSPENDED"),
        FALLBACK,
      ),
    ).toBe("Ton compte est suspendu.");
  });

  it("remplace la réponse anglaise du limiteur de débit", () => {
    expect(
      teamErrorMessage(new ApiError("Too Many Requests", 429), FALLBACK),
    ).toBe(TEAM_RATE_LIMIT_MESSAGE);
  });

  it.each<[string, unknown]>([
    ["une route inconnue de l'API", new ApiError("Not Found", 404)],
    ["une panne", new ApiError("Internal Server Error", 500)],
    ["une erreur sans message", new ApiError("Erreur du serveur (502)", 502)],
    ["un code étranger au contrat", new ApiError("Nope", 409, "OTHER")],
    ["une réponse illisible", new Error("Réponse de duel invalide.")],
    ["un réseau coupé", new TypeError("Failed to fetch")],
    ["une valeur quelconque", "boom"],
  ])("garde le texte de l'écran pour %s", (_cas, error) => {
    expect(teamErrorMessage(error, FALLBACK)).toBe(FALLBACK);
  });

  it("donne le code du contrat pour adapter l'écran", () => {
    expect(
      teamErrorCode(
        new ApiError(
          "Ce duel n’est pas en préparation.",
          409,
          "DUEL_NOT_PREPARING",
        ),
      ),
    ).toBe("DUEL_NOT_PREPARING");
    expect(teamErrorCode(new ApiError("Nope", 409, "OTHER"))).toBeNull();
    expect(teamErrorCode(new ApiError("Duel introuvable.", 404))).toBeNull();
    expect(teamErrorCode(new Error("NO_TEAM"))).toBeNull();
  });
});
