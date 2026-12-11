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

/**
 * Trophées et exploits d'un joueur : réservés à ses abonnés, comme le bilan d'activité,
 * et pour un compte privé à ses seuls amis (suivi réciproque).
 */
export function canSeeAchievements(
  player: Pick<Player, 'accountVisibility'>,
  relation: Pick<SocialProfileDetails, 'following' | 'followsMe'>,
): boolean {
  if (!relation.following) return false;
  return player.accountVisibility !== 'private' || relation.followsMe;
}

/**
 * Sorties d'un joueur (fil des amis, classement) : même règle que les trophées.
 * Les requêtes SQL du fil et du classement l'appliquent avant leur limite.
 */
export const canSeeActivities = canSeeAchievements;

/**
 * Distance d'un coéquipier au classement hebdomadaire de l'équipe : la sienne, celle d'un
 * compte public (un coéquipier n'a pas besoin de le suivre) et, pour un compte privé, celle
 * que `canSeeActivities` autorise, c'est-à-dire ses seuls amis réciproques. Un membre dont la
 * distance est cachée figure sans rang : un rang placé entre deux distances connues
 * l'encadrerait. Les blocages et les sanctions sont écartés avant, par le dépôt.
 */
export function canSeeTeamDistance(
  member: Pick<Player, 'id' | 'accountVisibility'>,
  viewerId: string,
  relation: Pick<SocialProfileDetails, 'following' | 'followsMe'>,
): boolean {
  if (member.id === viewerId) return true;
  if (member.accountVisibility !== 'private') return true;
  return canSeeActivities(member, relation);
}
