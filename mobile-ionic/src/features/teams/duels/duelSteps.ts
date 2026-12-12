import type { DuelDto } from "../../../services/teamsDto";

/** État d'une étape : franchie, en cours, à venir, ou point d'arrêt d'un duel refusé ou annulé. */
export type DuelStepState = "done" | "current" | "upcoming" | "stopped";

export interface DuelStep {
  label: string;
  state: DuelStepState;
}

const STEP_LABELS = ["Proposé", "Préparation", "En cours", "Fini"] as const;

/**
 * Étapes du duel. Un duel refusé s'arrête à la réponse ; un duel annulé à la
 * préparation s'il avait été accepté, sinon à la réponse. Les étapes suivantes
 * restent « à venir » pour montrer ce qui n'a pas eu lieu.
 */
export function duelSteps(
  duel: Pick<DuelDto, "status" | "answeredAt">,
): DuelStep[] {
  if (duel.status === "declined" || duel.status === "cancelled") {
    const stoppedAt = duel.status === "cancelled" && duel.answeredAt ? 2 : 1;
    const stopLabel = duel.status === "declined" ? "Refusé" : "Annulé";
    return STEP_LABELS.map((label, index) => {
      if (index < stoppedAt) return { label, state: "done" };
      if (index === stoppedAt) return { label: stopLabel, state: "stopped" };
      return { label, state: "upcoming" };
    });
  }

  const current = {
    proposed: 0,
    preparing: 1,
    active: 2,
    // La synchronisation fait encore partie de « En cours » : le résultat n'est pas connu.
    syncing: 2,
    closed: 3,
  }[duel.status];
  return STEP_LABELS.map((label, index) => ({
    label,
    state:
      index < current || duel.status === "closed"
        ? "done"
        : index === current
          ? "current"
          : "upcoming",
  }));
}
