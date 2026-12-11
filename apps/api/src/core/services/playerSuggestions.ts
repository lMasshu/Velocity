import type { PublicPlayer } from '../entities/player.js';
import type { MutualFriendPlayer } from '../ports/socialRepository.js';
import type { RankedSuggestion } from './homeZone.js';

/** Joueur qui me suit et que je ne suis pas encore. */
export interface FollowerSuggestion {
  player: PublicPlayer;
  reason: 'follows-you';
}

/** Joueur suivi par au moins un de mes amis réciproques. */
export interface MutualFriendSuggestion extends MutualFriendPlayer {
  reason: 'mutual-friends';
}

/** Suggestion d'ami, avec la raison affichée sur sa carte. */
export type PlayerSuggestion = FollowerSuggestion | RankedSuggestion | MutualFriendSuggestion;

export interface PlayerSuggestions {
  suggestions: PlayerSuggestion[];
  /** Faux tant que le joueur n'a aucune sortie GPS : les suggestions de proximité sont alors impossibles. */
  hasGpsActivity: boolean;
}

/**
 * Concatène les sources par ordre de priorité, sans doublon, dans la limite donnée.
 * Un joueur présent dans plusieurs sources garde la raison de la première.
 */
export function mergeSuggestions(sources: PlayerSuggestion[][], limit: number): PlayerSuggestion[] {
  const seen = new Set<string>();
  const merged: PlayerSuggestion[] = [];

  for (const source of sources) {
    for (const suggestion of source) {
      if (merged.length >= limit) return merged;
      if (seen.has(suggestion.player.id)) continue;
      seen.add(suggestion.player.id);
      merged.push(suggestion);
    }
  }

  return merged;
}
