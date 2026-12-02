import type { Player } from '../entities/player.js';
import type { SocialProfileDetails } from '../ports/socialRepository.js';

/** Profil d'un joueur vu par un autre : complet, ou restreint à l'en-tête. */
export type VisibleProfileDetails =
  | (SocialProfileDetails & { restricted: false })
  | (Pick<SocialProfileDetails, 'following' | 'followsMe'> & { restricted: true });

/**
 * Applique la visibilité du compte. Un compte privé ne montre ses statistiques et ses
 * abonnés et abonnements qu'à ses amis (suivi réciproque) ; les autres ne gardent que
 * l'état de suivi, pour pouvoir s'abonner.
 */
export function visibleProfileDetails(
  player: Pick<Player, 'accountVisibility'>,
  details: SocialProfileDetails,
): VisibleProfileDetails {
  const friends = details.following && details.followsMe;
  if (player.accountVisibility !== 'private' || friends) {
    return { ...details, restricted: false };
  }
  return { following: details.following, followsMe: details.followsMe, restricted: true };
}
