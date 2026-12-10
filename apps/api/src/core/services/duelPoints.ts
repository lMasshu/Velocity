import type { DuelOutcome, DuelPoints, DuelSide } from '../entities/duel.js';

/** Points d'équipe d'une victoire à 1 contre 1 (#199). */
export const DUEL_WIN_BASE_POINTS = 100;
/** Bonus d'une victoire par participant au-delà du premier, de chaque côté. */
export const DUEL_WIN_POINTS_PER_EXTRA_PARTICIPANT = 2;
/**
 * Part maximale des points du vainqueur qu'une défaite peut rapporter : 4/5, en fraction
 * d'entiers pour un arrondi exact (0,8 en virgule flottante perd parfois un point).
 */
const DUEL_LOSS_SHARE_NUMERATOR = 4;
const DUEL_LOSS_SHARE_DENOMINATOR = 5;

/** Points du vainqueur : augmentent très légèrement avec le nombre de participants. */
export function duelWinPoints(participantCount: number): number {
  return DUEL_WIN_BASE_POINTS + DUEL_WIN_POINTS_PER_EXTRA_PARTICIPANT * Math.max(0, participantCount - 1);
}

/**
 * Points d'un duel clos.
 * - Victoire : `duelWinPoints(participantCount)`.
 * - Défaite : proportionnelle à l'effort, `floor(W × 0,8 × perdant / vainqueur)`, toujours
 *   strictement inférieure aux points du vainqueur (`W − 1` au plus) ; 0 sans distance.
 * - Égalité : la moitié des points d'une victoire de chaque côté, sauf à 0 m contre 0 m (aucun
 *   effort, aucun point).
 */
export function duelPoints(
  outcome: DuelOutcome,
  totals: Record<DuelSide, number>,
  participantCount: number,
): DuelPoints {
  const win = duelWinPoints(participantCount);
  if (outcome === 'draw') {
    const half = totals.challenger === 0 && totals.challenged === 0 ? 0 : Math.floor(win / 2);
    return { challenger: half, challenged: half };
  }
  const winner: DuelSide = outcome;
  const loser: DuelSide = outcome === 'challenger' ? 'challenged' : 'challenger';
  const winnerMeters = totals[winner];
  const loss =
    winnerMeters > 0
      ? Math.min(
          win - 1,
          Math.floor(
            (win * DUEL_LOSS_SHARE_NUMERATOR * totals[loser]) / (DUEL_LOSS_SHARE_DENOMINATOR * winnerMeters),
          ),
        )
      : 0;
  return { [winner]: win, [loser]: Math.max(0, loss) } as DuelPoints;
}
