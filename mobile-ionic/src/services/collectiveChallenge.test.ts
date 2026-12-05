import { describe, expect, it } from "vitest";
import type { LiveRaid } from "../data/liveRaid";
import {
  collectiveChallengeScope,
  collectiveChallengeScopeLabel,
  collectiveChallengeStatus,
  collectiveChallengeTitle,
  collectiveProgress,
  collectiveProgressLabel,
  collectiveProgressValueText,
  estimatedContributionStatus,
  formatChallengePoints,
} from "./collectiveChallenge";

/** Espace insécable (U+00A0) avant l'unité, avant « % » et avant le deux-points. */
const NBSP = "\u00a0";

/** Séparateur des milliers de `Intl.NumberFormat("fr-FR")` : espace fine insécable (U+202F). */
const NNBSP = "\u202f";

type ProgressInput = Pick<LiveRaid, "maxHealth" | "currentHealth" | "status">;

function raid(
  maxHealth: number,
  currentHealth: number,
  status: LiveRaid["status"] = "active",
): ProgressInput {
  return { maxHealth, currentHealth, status };
}

describe("collectiveProgress", () => {
  it("compte les points atteints ensemble sur l'objectif commun", () => {
    expect(collectiveProgress(raid(100_000, 35_000))).toEqual({
      reached: 65_000,
      target: 100_000,
      percent: 65,
      completed: false,
    });
  });

  it("arrondit le pourcentage à l'inférieur, sans erreur de virgule flottante", () => {
    // 57 / 100 × 100 vaut 56,99… en virgule flottante.
    expect(collectiveProgress(raid(100, 43)).percent).toBe(57);
    expect(collectiveProgress(raid(100, 71)).percent).toBe(29);
    expect(collectiveProgress(raid(3, 1)).percent).toBe(66);
    // Un seul point sur 2 500 000 : la progression existe, mais reste sous 1 %.
    expect(collectiveProgress(raid(2_500_000, 2_499_999))).toMatchObject({
      reached: 1,
      percent: 0,
    });
  });

  it("plafonne à 99 % tant que l'objectif n'est pas déclaré atteint", () => {
    // 99,50004 % : un arrondi au plus proche afficherait déjà 100 %.
    expect(collectiveProgress(raid(2_500_000, 12_499))).toEqual({
      reached: 2_487_501,
      target: 2_500_000,
      percent: 99,
      completed: false,
    });

    for (const status of ["active", "settling", "expired"] as const) {
      expect(collectiveProgress(raid(2_500_000, 0, status))).toEqual({
        reached: 2_500_000,
        target: 2_500_000,
        percent: 99,
        completed: false,
      });
    }
  });

  it("n'affiche 100 % que pour un objectif atteint, d'après le statut du serveur", () => {
    expect(collectiveProgress(raid(2_500_000, 0, "completed"))).toEqual({
      reached: 2_500_000,
      target: 2_500_000,
      percent: 100,
      completed: true,
    });
    // Le statut fait foi, même si la progression reçue n'est pas au complet.
    expect(collectiveProgress(raid(100, 40, "completed"))).toEqual({
      reached: 60,
      target: 100,
      percent: 100,
      completed: true,
    });
  });

  it("borne la progression entre 0 et l'objectif", () => {
    // Reste supérieur à l'objectif : aucune progression.
    expect(collectiveProgress(raid(100, 150))).toEqual({
      reached: 0,
      target: 100,
      percent: 0,
      completed: false,
    });
    // Reste négatif : la progression ne dépasse jamais l'objectif.
    expect(collectiveProgress(raid(100, -50))).toEqual({
      reached: 100,
      target: 100,
      percent: 99,
      completed: false,
    });
  });

  it("ramène un objectif nul ou négatif à 0, sans division par zéro", () => {
    expect(collectiveProgress(raid(0, 0))).toEqual({
      reached: 0,
      target: 0,
      percent: 0,
      completed: false,
    });
    expect(collectiveProgress(raid(-100, -150))).toEqual({
      reached: 0,
      target: 0,
      percent: 0,
      completed: false,
    });
    expect(collectiveProgress(raid(0, 0, "completed"))).toEqual({
      reached: 0,
      target: 0,
      percent: 100,
      completed: true,
    });
  });

  it("n'invente aucune progression à partir d'une valeur non finie", () => {
    for (const maxHealth of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(collectiveProgress(raid(maxHealth, 0))).toEqual({
        reached: 0,
        target: 0,
        percent: 0,
        completed: false,
      });
    }

    for (const currentHealth of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(collectiveProgress(raid(100, currentHealth))).toEqual({
        reached: 0,
        target: 100,
        percent: 0,
        completed: false,
      });
    }
  });
});

describe("portée d'un défi collectif", () => {
  it.each([
    ["national", "national", "National"],
    ["regional", "regional", "Régional"],
    [null, "event", "Événement"],
    [undefined, "event", "Événement"],
  ] as const)("classe la portée %s", (scope, expected, label) => {
    expect(collectiveChallengeScope({ scope })).toBe(expected);
    expect(collectiveChallengeScopeLabel({ scope })).toBe(label);
  });

  it("traite une portée absente ou inconnue comme un événement", () => {
    expect(collectiveChallengeScope({})).toBe("event");

    // Le client ne valide pas la réponse de l'API : une portée future y passerait telle quelle.
    const fromApi: Pick<LiveRaid, "scope"> = JSON.parse('{"scope":"global"}');
    expect(collectiveChallengeScope(fromApi)).toBe("event");
    expect(collectiveChallengeScopeLabel(fromApi)).toBe("Événement");
  });
});

describe("collectiveChallengeTitle", () => {
  it("nomme le défi d'après son territoire ou son événement", () => {
    expect(collectiveChallengeTitle({ name: "Bretagne" })).toBe(
      "Défi collectif · Bretagne",
    );
    expect(collectiveChallengeTitle({ name: "France" })).toBe(
      "Défi collectif · France",
    );
    expect(collectiveChallengeTitle({ name: "  Semi de Lille " })).toBe(
      "Défi collectif · Semi de Lille",
    );
  });

  it("ne laisse pas de séparateur orphelin sans nom", () => {
    expect(collectiveChallengeTitle({ name: "" })).toBe("Défi collectif");
    expect(collectiveChallengeTitle({ name: "   " })).toBe("Défi collectif");
  });
});

describe("collectiveProgressLabel", () => {
  it("nomme la barre d'après le défi, nom rogné", () => {
    expect(collectiveProgressLabel({ name: "France" })).toBe(
      "Progression collective : France",
    );
    expect(collectiveProgressLabel({ name: "  Semi de Lille " })).toBe(
      "Progression collective : Semi de Lille",
    );
  });

  it("garde « Progression collective » sans nom, sans deux-points orphelin", () => {
    expect(collectiveProgressLabel({ name: "" })).toBe(
      "Progression collective",
    );
    expect(collectiveProgressLabel({ name: "   " })).toBe(
      "Progression collective",
    );
  });
});

describe("formatChallengePoints", () => {
  it("accorde l'unité : singulier pour 0 et 1", () => {
    expect(formatChallengePoints(2)).toBe(`2${NBSP}points`);
    expect(formatChallengePoints(1)).toBe(`1${NBSP}point`);
    expect(formatChallengePoints(0)).toBe(`0${NBSP}point`);
  });

  it("sépare les milliers à la française, avec une espace insécable avant l'unité", () => {
    expect(formatChallengePoints(1234)).toBe(`1${NNBSP}234${NBSP}points`);
    expect(formatChallengePoints(250_000)).toBe(`250${NNBSP}000${NBSP}points`);
  });

  it("arrondit à l'entier et traite une valeur non finie comme 0", () => {
    expect(formatChallengePoints(1234.6)).toBe(`1${NNBSP}235${NBSP}points`);
    expect(formatChallengePoints(Number.NaN)).toBe(`0${NBSP}point`);
    expect(formatChallengePoints(Number.POSITIVE_INFINITY)).toBe(
      `0${NBSP}point`,
    );
  });
});

describe("collectiveProgressValueText", () => {
  it("décrit la barre pour les lecteurs d'écran", () => {
    expect(
      collectiveProgressValueText(collectiveProgress(raid(100_000, 35_000))),
    ).toBe(`65${NNBSP}000${NBSP}points sur 100${NNBSP}000 (65${NBSP}%)`);
  });

  it("accorde le singulier et garde le plafond avant l'objectif atteint", () => {
    expect(
      collectiveProgressValueText(
        collectiveProgress(raid(2_500_000, 2_499_999)),
      ),
    ).toBe(`1${NBSP}point sur 2${NNBSP}500${NNBSP}000 (0${NBSP}%)`);
    expect(
      collectiveProgressValueText(collectiveProgress(raid(250_000, 0))),
    ).toBe(`250${NNBSP}000${NBSP}points sur 250${NNBSP}000 (99${NBSP}%)`);
  });

  it("annonce 100 % une fois l'objectif collectif atteint", () => {
    expect(
      collectiveProgressValueText(
        collectiveProgress(raid(250_000, 0, "completed")),
      ),
    ).toBe(`250${NNBSP}000${NBSP}points sur 250${NNBSP}000 (100${NBSP}%)`);
  });
});

describe("collectiveChallengeStatus", () => {
  it("résume le défi visé, la progression commune et la contribution confirmée", () => {
    // Insécables avant « % » et avant le deux-points : aucun signe seul en début de ligne.
    expect(
      collectiveChallengeStatus({
        name: "France",
        maxHealth: 2_500_000,
        currentHealth: 875_000,
        status: "active",
        personalDamage: 1234,
      }),
    ).toBe(
      `Défi collectif · France · 65${NBSP}% · Ta contribution${NBSP}: 1${NNBSP}234${NBSP}points`,
    );
  });
});

describe("estimatedContributionStatus", () => {
  it("arrondit l'estimation à l'inférieur et garde le singulier pour 0 et 1", () => {
    expect(estimatedContributionStatus(0)).toBe(
      `≈ 0${NBSP}point estimé · En attente de validation`,
    );
    // 1,9 s'affiche 1 : l'accord suit la valeur arrondie.
    expect(estimatedContributionStatus(1.9)).toBe(
      `≈ 1${NBSP}point estimé · En attente de validation`,
    );
  });

  it("passe au pluriel à partir de 2", () => {
    expect(estimatedContributionStatus(2)).toBe(
      `≈ 2${NBSP}points estimés · En attente de validation`,
    );
    expect(estimatedContributionStatus(12.7)).toBe(
      `≈ 12${NBSP}points estimés · En attente de validation`,
    );
  });

  it("sépare les milliers à la française", () => {
    expect(estimatedContributionStatus(1234.5)).toBe(
      `≈ 1${NNBSP}234${NBSP}points estimés · En attente de validation`,
    );
  });

  it("n'invente aucune estimation pour une valeur non finie", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(estimatedContributionStatus(value)).toBe(
        `≈ 0${NBSP}point estimé · En attente de validation`,
      );
    }
  });
});
