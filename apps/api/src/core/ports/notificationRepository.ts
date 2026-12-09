import type { PublicPlayer } from '../entities/player.js';

/** Trophée cité par une notification. */
export interface NotifiedTrophy {
  id: string;
  name: string;
}

/** Événements de jeu notifiés (sans auteur) et leurs détails affichés. */
export type GameNotification =
  | { type: 'raid_started'; data: { raidId: string; bossName: string; national: boolean } }
  | { type: 'raid_defeated'; data: { raidId: string; bossName: string; xp: number } }
  | { type: 'quest_completed'; data: { questId: string; xp: number; trophies: NotifiedTrophy[] } }
  | { type: 'achievement'; data: { trophy: NotifiedTrophy } }
  // Invitation dans une équipe (#150) : jamais de nom de joueur, le nom d'équipe est figé à l'envoi.
  | { type: 'team_invitation'; data: { invitationId: string; teamName: string } }
  // Duels (#150), dédoublonnés par l'identifiant du duel : jamais de distance ni de nom de joueur.
  // Duel reçu par le capitaine défié (`teamName` : équipe qui défie).
  | { type: 'duel_received'; data: { duelId: string; teamName: string } }
  // Joueur ajouté à une sélection (`teamName` : équipe adverse).
  | { type: 'duel_selected'; data: { duelId: string; teamName: string } }
  // Duel clos, pour chaque participant : insérée dans la transaction de clôture.
  | { type: 'duel_closed'; data: { duelId: string } }
  // Récompense cosmétique débloquée (#168), dédoublonnée par son identifiant : nom figé à l'envoi.
  | { type: 'reward_unlocked'; data: { reward: { id: string; name: string } } };

export type NotificationType = 'follow' | GameNotification['type'];

interface NotificationBase {
  id: string;
  createdAt: Date;
  read: boolean;
}

/** « X a commencé à te suivre ». */
export interface FollowNotification extends NotificationBase {
  type: 'follow';
  /** Joueur à l'origine de l'événement (celui qui suit). */
  actor: PublicPlayer;
  /** Le destinataire suit déjà l'auteur en retour. */
  followingBack: boolean;
}

/** Notification vue par son destinataire. */
export type PlayerNotification = FollowNotification | (NotificationBase & GameNotification);

export interface INotificationRepository {
  /** Crée « actor te suit », ou la ravive (non lue, datée de maintenant) si elle existe déjà. */
  upsertFollow(recipientId: string, actorId: string): Promise<void>;
  /** Retire « actor te suit » (l'auteur ne suit plus le destinataire). */
  removeFollow(recipientId: string, actorId: string): Promise<void>;
  /**
   * Notifie un événement de jeu. `eventKey` identifie l'événement (raid, quête, trophée) :
   * le même événement rejoué ne crée pas de seconde notification.
   */
  addGameEvent(recipientId: string, notification: GameNotification, eventKey: string): Promise<void>;
  /**
   * Notifications du joueur, la plus récente en premier. Un suivi dont l'auteur est restreint
   * (banni, ou suspendu sans fin ou jusqu'à une date future, voir `activeAccountRestriction`)
   * est masqué avant `limit`, sans être supprimé : il revient à la levée de la sanction.
   * Une notification sans auteur (événement de jeu) n'est jamais masquée.
   */
  list(recipientId: string, limit: number): Promise<PlayerNotification[]>;
  /**
   * Non lues parmi celles que `list` peut montrer : un auteur restreint n'y compte pas,
   * un événement de jeu (sans auteur) toujours.
   */
  unreadCount(recipientId: string): Promise<number>;
  /**
   * Marque lues (ou non lues) les notifications du joueur que `list` peut montrer ; toutes
   * celles-là si `ids` est absent, événements de jeu compris. Les identifiants qui ne lui
   * appartiennent pas sont ignorés. Celle d'un auteur restreint garde son état, même nommée
   * dans `ids` : elle revient telle quelle à la levée de la sanction.
   */
  setRead(recipientId: string, ids: string[] | undefined, read: boolean): Promise<void>;
}
