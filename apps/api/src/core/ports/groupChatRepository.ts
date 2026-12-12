import type { GroupChatDetails, GroupChatMessage, GroupChatSummary } from '../entities/groupChat.js';
import type { PublicPlayer } from '../entities/player.js';

/** Lecture d'un groupe par l'un de ses membres. */
export interface GroupChatReader {
  groupId: string;
  /** Joueur du jeton. */
  playerId: string;
  /** `IModerationRepository.hiddenPlayerIds(playerId)` : bloqués dans un sens ou l'autre. */
  hiddenIds: readonly string[];
}

export interface NewGroupChat {
  /** Joueur du jeton. */
  creatorId: string;
  /** Identifiant de création fourni par le client, en minuscules. */
  clientGroupId: string;
  /** Nom normalisé par `normalizeGroupChatName`, ou `null` pour un groupe créé sans nom. */
  name: string | null;
  /**
   * Amis choisis, validés par `isValidGroupChatCreationSelection` : 2 à 24 identifiants
   * distincts, en minuscules, sans le créateur.
   */
  memberIds: readonly string[];
  /** `hiddenPlayerIds(creatorId)`. */
  hiddenIds: readonly string[];
}

/** Refus de la création, dans l'ordre de leurs contrôles. */
export type GroupChatCreationRefusal =
  | 'creation-conflict'
  | 'player-not-found'
  | 'not-mutual-friend'
  | 'creator-group-limit'
  | 'member-group-limit';

export interface GroupChatRename {
  groupId: string;
  /** Joueur du jeton. */
  playerId: string;
  /** Nom normalisé par `normalizeGroupChatName`. */
  name: string;
}

export interface GroupChatAddition {
  groupId: string;
  /** Membre qui ajoute : joueur du jeton. */
  requesterId: string;
  /**
   * Joueurs à ajouter, validés par `isValidGroupChatAddition` (1 à 24 identifiants distincts,
   * en minuscules, sans le sien), dans l'ordre de la requête.
   */
  playerIds: readonly string[];
  /** `hiddenPlayerIds(requesterId)`. */
  hiddenIds: readonly string[];
}

/** Refus de l'ajout, dans l'ordre de leurs contrôles. */
export type GroupChatAdditionRefusal =
  | 'group-not-found'
  | 'player-not-found'
  | 'not-mutual-friend'
  | 'group-full'
  | 'member-group-limit';

export interface GroupChatDeparture {
  groupId: string;
  /** Joueur du jeton, qui quitte le groupe. */
  playerId: string;
}

export interface GroupChatPageRequest extends GroupChatReader {
  /** Identifiant du plus ancien message de la page précédente ; `undefined` pour les plus récents. */
  before: string | undefined;
  /** Messages au plus : la route demande `limit + 1` pour savoir s'il reste une page. */
  limit: number;
}

export interface NewGroupChatMessage {
  groupId: string;
  /** Joueur du jeton. */
  senderId: string;
  /** Identifiant d'envoi fourni par le client, en minuscules, conservé à chaque réessai. */
  clientMessageId: string;
  /** Texte normalisé par `normalizeGroupChatMessageText`. */
  text: string;
  /** Message du groupe auquel il répond, en minuscules ; absent pour un message ordinaire. */
  replyToId?: string;
  /**
   * `hiddenPlayerIds(senderId)`, pour vérifier que l'auteur voit le message cité
   * (`isValidGroupChatReplyTarget`) ; vide par défaut, lu seulement avec `replyToId`.
   */
  hiddenIds?: readonly string[];
}

/** Modification d'un de ses messages (`PATCH …/messages/:messageId`). */
export interface GroupChatMessageEdit {
  groupId: string;
  /** Joueur du jeton : seul l'auteur modifie son message. */
  playerId: string;
  messageId: string;
  /** Texte normalisé par `normalizeGroupChatMessageText`. */
  text: string;
  /** Heure de Node de la décision (`decideMessageEdit`), écrite dans `edited_at`. */
  now: Date;
  /** `hiddenPlayerIds(playerId)`, pour le message cité du message renvoyé. */
  hiddenIds: readonly string[];
}

/** Suppression pour tout le monde d'un de ses messages (`DELETE …/messages/:messageId`). */
export interface GroupChatMessageDeletion {
  groupId: string;
  /** Joueur du jeton : seul l'auteur supprime son message. */
  playerId: string;
  messageId: string;
  /** Heure de Node, écrite dans `deleted_at`. */
  now: Date;
}

/** Refus propres à la modification d'un message, dans l'ordre de leurs contrôles. */
export type GroupChatMessageEditRefusal =
  | 'group-not-found'
  | 'own-message-not-found'
  | 'message-deleted'
  | 'edit-window-closed';

export interface GroupChatReadMark {
  groupId: string;
  /** Joueur du jeton. */
  playerId: string;
  /** Identifiant du message le plus récent affiché. */
  through: string;
}

/** Tous les refus du dépôt, que le service traduit en réponses HTTP (contrat de l'API). */
export type GroupChatRefusal =
  | GroupChatCreationRefusal
  | GroupChatAdditionRefusal
  | GroupChatMessageEditRefusal
  | 'message-conflict'
  | 'message-not-found'
  | 'reply-unavailable';

/**
 * Discussions de groupe (entités : `entities/groupChat.ts` ; règles : `services/groupChatRules.ts` ;
 * contrat : docs/api-reference.md, « Discussions de groupe »). Le joueur est toujours celui du
 * jeton : `playerId`, `creatorId`, `requesterId` et `senderId` viennent de `req.user.sub`,
 * jamais du corps, de l'URL ou d'un en-tête.
 *
 * Garanties attendues de l'implémentation PostgreSQL :
 * - Accès : l'appartenance est vérifiée en SQL à chaque appel. Un groupe inconnu et un groupe
 *   dont le joueur n'est pas (ou plus) membre donnent la même réponse (`null` ou
 *   `'group-not-found'`), pour que la route réponde le même 404.
 * - Ordre des positions : toute insertion dans `group_chat_messages` d'un groupe existant suit
 *   `SELECT 1 FROM group_chats WHERE id = $1 FOR NO KEY UPDATE` (envoi, renommage, ajout) ou
 *   `FOR UPDATE` (départ, qui peut supprimer le groupe), exécuté dans une instruction ANTÉRIEURE
 *   à l'INSERT qui appelle la séquence de `position`. Une position ne devient donc visible
 *   qu'après toutes les positions plus petites du groupe : ni un filigrane ni un relevé ne
 *   sautent un message validé plus tard. La création n'en a pas besoin : son groupe reste
 *   invisible des autres transactions jusqu'au COMMIT.
 * - Plafond de 100 groupes tenu sous concurrence : après l'éventuel verrou du groupe, un verrou
 *   consultatif transactionnel par joueur dont l'appartenance va être créée,
 *   `pg_advisory_xact_lock(hashtextextended('group_chat_member:' || id::text, 0))`, pris dans
 *   l'ordre croissant des identifiants (`SELECT … FROM unnest($1::uuid[]) AS id ORDER BY id` :
 *   PostgreSQL évalue la liste de sélection après le tri), puis le compte de ses appartenances.
 *   Aucun verrou de groupe n'est pris après un verrou consultatif : pas d'interblocage.
 * - Ordre des verrous : le groupe (un seul par transaction), puis les verrous consultatifs.
 *   Jamais de verrou explicite sur `players` (les sorties et les défis du jour les verrouillent
 *   dans leur propre ordre), ni sur `follows` : un suivi retiré pendant un ajout est sans effet
 *   sur l'appartenance, comme un suivi retiré après.
 * - Joueurs masqués, propres à chaque lecteur : un message est visible si son auteur et sa cible
 *   éventuelle ne sont ni dans `hiddenIds` (`NOT (x = ANY($n::uuid[]))`) ni restreints
 *   (`NOT EXISTS (SELECT 1 FROM players p WHERE p.id = x AND <restrictedAccountSql('p')>)`, que
 *   l'index partiel des comptes restreints sert sans relire chaque joueur) ; un membre visible de
 *   même. Jamais de jointure interne ni de `OR EXISTS` sur un joueur visible. Filtres avant toute
 *   limite ; rien n'est supprimé : tout revient à la levée du blocage ou de la sanction.
 * - Repères `before` et `through` cherchés dans le groupe SANS filtre de visibilité (#123) : la
 *   réponse ne dépend pas de l'état de leur auteur.
 * - La capacité de 25 et le plafond de 100 comptent toutes les appartenances, masquées et
 *   restreintes comprises.
 * - Unicité par `INSERT … ON CONFLICT … RETURNING`, jamais en attrapant l'erreur 23505, qui
 *   annule la transaction. Identifiants validés en amont (schémas Zod), sinon erreur 22P02.
 * - Positions : BIGINT jamais renvoyé ; node-postgres les lit en chaînes : les comparer en SQL.
 * - Message cité par une réponse : construit pour chaque lecteur par `toGroupChatReply`, sa
 *   visibilité (`isGroupChatQuotedVisible`) recopiée en SQL avec les mêmes filtres que la
 *   lecture ; indisponible, ni son auteur ni son texte ne sont lus. Extrait : `LEFT(body, 160)`.
 * - Modification et suppression d'un message : décidées par `decideMessageEdit` et
 *   `decideMessageDeletion` (`services/messageEditing.ts`) avec l'heure de Node (`now`), sur la
 *   ligne relue `FOR UPDATE` sous le verrou du groupe ; le message garde sa position.
 * - Joueurs complets lus par `PUBLIC_COLUMNS` et `toPublicPlayer` (`pgSocialRepo.ts`) ; auteur,
 *   cible et aperçu réduits à `id`, `username` et `avatarUrl` (`avatarPath`) ; messages
 *   construits par `toGroupChatMessage`.
 * - Un compte supprimé (hors API) emporte en cascade ses appartenances, ses messages et les
 *   ajouts qui le visent ; un groupe resté sans membre n'est plus lu par personne.
 *
 * L'implémentation en mémoire sérialise ses écritures (file de promesses, comme
 * `InMemoryTeamRepository`) pour que les tests HTTP concurrents se comportent comme PostgreSQL,
 * tient son propre compteur de positions et applique les prédicats de `groupChatRules.ts`
 * (`isGroupChatMessageVisible`, `isInGroupChatHistory`, `isUnreadGroupChatMessage`,
 * `advanceGroupChatReadPosition`, `groupChatActivityPosition`, `toGroupChatPreview`,
 * `isGroupChatQuotedVisible`, `isValidGroupChatReplyTarget`, `toGroupChatReply`,
 * `decideMessageEdit`, `decideMessageDeletion`,
 * `isSameGroupChatCreation`, `exceedsGroupChatCapacity`, `hasReachedGroupChatLimit`,
 * `compareGroupChatPlayers`, `toGroupChatMessage`) ; un compte est restreint selon
 * `activeAccountRestriction`.
 */
export interface IGroupChatRepository {
  /**
   * Amis réciproques visibles du joueur, pour choisir les membres (`GET /api/friends/mutual`) :
   * joueurs qu'il suit et qui le suivent, sauf comptes restreints et `hiddenIds`, par
   * `lower(username)` puis `id`, sans limite.
   */
  listMutualFriends(playerId: string, hiddenIds: readonly string[]): Promise<PublicPlayer[]>;

  /**
   * Groupes du joueur (100 au plus par le plafond, aucune limite ici), tels qu'il les voit
   * (`GroupChatSummary`), du plus récemment actif au plus ancien : `groupChatActivityPosition`
   * décroissante, puis `id`. `lastMessage` : dernier message visible de son historique, tout
   * type, passé par `toGroupChatPreview` (PostgreSQL peut lire `LEFT(body, 160)`). `members` :
   * trois autres membres visibles au plus, `compareGroupChatPlayers`. `memberCount` : membres
   * visibles, lui compris. Vide sans groupe.
   */
  listGroups(playerId: string, hiddenIds: readonly string[]): Promise<GroupChatSummary[]>;

  /**
   * Somme de ses non-lus sur tous ses groupes (`isUnreadGroupChatMessage`) : `groupUnreadCount`
   * de `GET /api/messages/unread-count`, relevé toutes les 5 s par chaque client. Une seule
   * requête, par l'index `(group_id, position DESC)` au-delà de
   * `GREATEST(last_read_position, joined_position)`, filtres de visibilité en `NOT EXISTS`.
   * Nombre exact, sans plafond.
   */
  countUnread(playerId: string, hiddenIds: readonly string[]): Promise<number>;

  /**
   * Création, en une transaction, dans cet ordre (chaque contrôle porte sur toute la liste
   * avant le suivant) :
   * 1. verrous consultatifs du créateur et des `memberIds`, par identifiant croissant : deux
   *    créations simultanées du même créateur se suivent ;
   * 2. groupe existant `(created_by, client_group_id)` : si `isSameGroupChatCreation` avec le
   *    nom de son événement `created` et les membres actuels dont `joined_position` est la
   *    position de cet événement, renvoie le détail actuel vu par le créateur, sans aucune
   *    écriture (réessai) ; sinon `'creation-conflict'` ;
   * 3. `'player-not-found'` si l'un des `memberIds` est inconnu, restreint ou dans `hiddenIds` ;
   * 4. `'not-mutual-friend'` si l'un d'eux ne suit pas le créateur ou n'est pas suivi par lui ;
   * 5. `'creator-group-limit'` si le créateur appartient déjà à 100 groupes, puis
   *    `'member-group-limit'` si l'un des `memberIds` y appartient (`hasReachedGroupChatLimit`) ;
   * 6. INSERT `group_chats` ; INSERT de l'événement `created` (auteur : le créateur, `body` : le
   *    nom) RETURNING `position` ; une appartenance par membre, créateur compris, avec
   *    `joined_position = last_read_position =` cette position, `added_by` NULL pour le créateur
   *    et égal au créateur pour les autres. Aucun événement `member_added` à la création.
   * Renvoie le détail vu par le créateur (comme `findDetails`), le même pour un réessai.
   */
  create(request: NewGroupChat): Promise<GroupChatDetails | GroupChatCreationRefusal>;

  /**
   * Détail du groupe vu par un membre ; `null` si le groupe est inconnu ou si le joueur n'en est
   * pas membre. `members` : le lecteur en tête (`isMe`), puis les membres visibles par
   * `compareGroupChatPlayers`.
   */
  findDetails(reader: GroupChatReader): Promise<GroupChatDetails | null>;

  /**
   * Renommage, en une transaction sous `FOR NO KEY UPDATE` du groupe : `'group-not-found'`
   * (groupe inconnu, ou appartenance absente relue sous le verrou) ; `'unchanged'` si c'est
   * déjà le nom actuel (égalité exacte), sans écriture ; sinon UPDATE du nom et événement
   * `renamed` (auteur : le membre, `body` : le nouveau nom), puis `'renamed'`.
   */
  rename(request: GroupChatRename): Promise<'renamed' | 'unchanged' | 'group-not-found'>;

  /**
   * Ajout, en une transaction, dans cet ordre (chaque contrôle porte sur toute la liste avant
   * le suivant) :
   * 1. `SELECT 1 FROM group_chats WHERE id = $1 FOR NO KEY UPDATE`, puis appartenance de
   *    l'auteur relue sous ce verrou : `'group-not-found'` ;
   * 2. `'player-not-found'` : un joueur inconnu, restreint ou dans `hiddenIds`, même déjà membre ;
   * 3. `'not-mutual-friend'` : un joueur qui ne suit pas l'auteur ou n'est pas suivi par lui,
   *    même déjà membre ; l'amitié avec les autres membres n'est pas exigée ;
   * 4. les joueurs déjà membres sortent de la liste, sans erreur ; s'il n'en reste aucun :
   *    `'added'` sans écriture ;
   * 5. `'group-full'` si toutes les appartenances actuelles plus les nouvelles dépassent 25
   *    (`exceedsGroupChatCapacity`) ;
   * 6. verrous consultatifs des nouveaux membres (identifiant croissant), puis
   *    `'member-group-limit'` si l'un d'eux appartient déjà à 100 groupes ;
   * 7. pour chaque nouveau membre, dans l'ordre de `playerIds` : événement `member_added`
   *    (auteur : `requesterId`, cible : le joueur) RETURNING `position`, puis son appartenance,
   *    `joined_position = last_read_position =` cette position, `added_by = requesterId`.
   * Tout ou rien : un refus n'ajoute personne.
   */
  addMembers(request: GroupChatAddition): Promise<'added' | GroupChatAdditionRefusal>;

  /**
   * Départ, en une transaction sous `FOR UPDATE` du groupe : DELETE de son appartenance (aucune
   * ligne : `'group-not-found'`) ; s'il ne reste aucune appartenance, masquées et restreintes
   * comprises, DELETE du groupe (messages et appartenances en cascade, sans événement) et
   * `'deleted'` ; sinon événement `member_left` (auteur : le joueur) et `'left'`.
   */
  leave(request: GroupChatDeparture): Promise<'left' | 'deleted' | 'group-not-found'>;

  /**
   * Page de l'historique du lecteur (`isInGroupChatHistory`), messages visibles seulement
   * (`isGroupChatMessageVisible`, filtres avant la limite), du plus récent au plus ancien,
   * `limit` au plus. Avec `before` : positions inférieures à celle du message `before`, cherché
   * dans le groupe sans filtre de visibilité ; un repère inconnu ou d'un autre groupe donne une
   * page vide. `null` si le groupe est inconnu ou si le lecteur n'en est pas membre.
   */
  listMessages(request: GroupChatPageRequest): Promise<GroupChatMessage[] | null>;

  /**
   * Envoi, en une transaction : `SELECT 1 FROM group_chats WHERE id = $1 FOR NO KEY UPDATE`
   * AVANT l'INSERT qui appelle la séquence, puis appartenance relue sous ce verrou
   * (`'group-not-found'`, y compris pour un réessai après un départ). Avec `replyToId` et sans
   * envoi déjà enregistré pour cet identifiant, la cible est vérifiée sous ce verrou
   * (`isValidGroupChatReplyTarget`) : sinon `'reply-unavailable'`, sans écriture. Puis
   * `INSERT … ON CONFLICT (sender_id, client_message_id) DO UPDATE SET body = EXCLUDED.body
   * WHERE group_chat_messages.group_id = EXCLUDED.group_id AND group_chat_messages.body =
   * EXCLUDED.body AND group_chat_messages.reply_to_id IS NOT DISTINCT FROM EXCLUDED.reply_to_id
   * RETURNING …`. Un réessai identique renvoie le même message (même `id`, même `createdAt`),
   * même concurrent ; un autre groupe, un autre texte (message modifié ou supprimé depuis
   * compris) ou une autre cible ne renvoie aucune ligne : `'message-conflict'`. Les identifiants
   * d'envoi du 1 à 1 (`private_messages`) sont à part.
   */
  send(
    message: NewGroupChatMessage,
  ): Promise<GroupChatMessage | 'group-not-found' | 'message-conflict' | 'reply-unavailable'>;

  /**
   * Modification, en une transaction sous `FOR NO KEY UPDATE` du groupe : appartenance relue
   * sous ce verrou (`'group-not-found'`), puis le message relu `FOR UPDATE`, qui doit être un
   * message `text` du groupe, dans l'historique du membre (sinon `'own-message-not-found'`),
   * puis `decideMessageEdit` : message d'un autre (`'own-message-not-found'`), supprimé
   * (`'message-deleted'`), texte identique (aucune écriture), délai passé
   * (`'edit-window-closed'`), sinon `body` et `edited_at = now`. Renvoie le message vu par
   * l'auteur, à sa place dans l'historique.
   */
  editMessage(request: GroupChatMessageEdit): Promise<GroupChatMessage | GroupChatMessageEditRefusal>;

  /**
   * Suppression pour tout le monde, en une transaction sous `FOR NO KEY UPDATE` du groupe :
   * mêmes contrôles que la modification jusqu'à `decideMessageDeletion`, sans délai. Efface
   * `body` et `reply_to_id`, pose `deleted_at = now` et garde `edited_at`. Déjà supprimé :
   * `'deleted'` sans écriture (idempotent).
   */
  deleteMessage(request: GroupChatMessageDeletion): Promise<'deleted' | 'group-not-found' | 'own-message-not-found'>;

  /**
   * Repère de lecture, en une instruction et sans verrou du groupe : appartenance
   * (`'group-not-found'`), message `through` du groupe dans l'historique du lecteur, cherché sans
   * filtre de visibilité (`'message-not-found'`), puis
   * `last_read_position = GREATEST(last_read_position, position)`
   * (`advanceGroupChatReadPosition`). Idempotent ; un repère plus ancien ne fait rien reculer.
   */
  markRead(request: GroupChatReadMark): Promise<'marked' | 'group-not-found' | 'message-not-found'>;

  /**
   * Destinataires d'un signal de messagerie en temps réel (`MessageSignals`) dont `authorId`
   * est l'auteur : membres actuels du groupe qui voient l'auteur, mêmes règles que la lecture
   * (`isGroupChatMessageVisible`) vues depuis chaque membre. Aucun blocage dans un sens ou
   * l'autre entre le membre et l'auteur, aucun des deux restreint (`activeAccountRestriction`) :
   * un auteur restreint n'a aucun destinataire. L'auteur figure dans la liste s'il est membre
   * (ses autres appareils) : son absence sert de contrôle d'appartenance à « en train d'écrire ».
   * Une seule requête, sans verrou ni relecture membre par membre ; groupe inconnu ou supprimé :
   * liste vide. Ordre non garanti.
   */
  signalRecipients(groupId: string, authorId: string): Promise<string[]>;

  /**
   * Destinataires de « en train d'écrire » de `authorId` : `null` si l'auteur n'est pas membre
   * (même contrôle que l'envoi : la route répond `404`), sinon les AUTRES membres de
   * `signalRecipients` dont le « Vu » (`readReceipts`, #222) est actif, et seulement si celui de
   * l'auteur l'est aussi (liste vide sinon) : comme sur Instagram, les trois points suivent le
   * réglage qui cache les confirmations de lecture. Même requête unique que `signalRecipients`.
   */
  typingRecipients(groupId: string, authorId: string): Promise<string[] | null>;
}
