import type { Player } from '../entities/player.js';
import type { IGroupChatRepository } from '../ports/groupChatRepository.js';
import type { IMessageEventBus, MessageSignal } from '../ports/messageEvents.js';
import type { IPlayerRepository } from '../ports/playerRepository.js';

/** Journal des échecs de publication ; `console.error` par défaut. */
export type MessageSignalErrorLogger = (message: string, error: unknown) => void;

/** « Vu » permis dans une conversation : réglage actif chez les deux joueurs (#222). */
export function readReceiptsShown(
  reader: Pick<Player, 'readReceipts'> | null,
  peer: Pick<Player, 'readReceipts'> | null,
): boolean {
  if (!reader || !peer) return false;
  return (reader.readReceipts ?? true) && (peer.readReceipts ?? true);
}

/**
 * Qui reçoit quel signal de la messagerie en temps réel (contrat : docs/api-reference.md,
 * « Messagerie en temps réel »). Chaque méthode est appelée par la route APRÈS l'écriture
 * validée (le dépôt a rendu la main, transaction close).
 *
 * Une publication ne fait jamais échouer ni attendre l'écriture qui l'a déclenchée : la route
 * appelle sans `await`, et toute erreur (destinataires illisibles, abonné en échec) est
 * journalisée ici. Les promesses renvoyées ne sont attendues que par les tests.
 *
 * Les droits ont déjà été vérifiés par la route (joueur visible, suivi réciproque, appartenance) ;
 * en groupe, seuls les membres actuels qui voient l'auteur reçoivent un signal
 * (`IGroupChatRepository.signalRecipients`, une requête).
 */
export class MessageSignals {
  constructor(
    private readonly bus: IMessageEventBus,
    private readonly groups: Pick<IGroupChatRepository, 'signalRecipients' | 'typingRecipients'>,
    private readonly players: Pick<IPlayerRepository, 'findById'>,
    private readonly logError: MessageSignalErrorLogger = (message, error) => console.error(message, error),
  ) {}

  /**
   * Envoi, modification ou suppression d'un message 1 à 1 : l'auteur (ses autres appareils) et
   * le destinataire, chacun avec l'identifiant de l'autre.
   */
  conversationChanged(authorId: string, peerId: string): Promise<void> {
    return this.guarded('conversation', async () => {
      this.publish([authorId], { type: 'conversation', peerId });
      this.publish([peerId], { type: 'conversation', peerId: authorId });
    });
  }

  /**
   * Lecture 1 à 1 (`read-state`) : le lecteur (ses autres appareils, pour la pastille), et le
   * pair seulement si le « Vu » est actif chez les deux. Sinon le signal lui dirait quand
   * l'autre a lu, ce que le réglage doit cacher. Les deux remises partent ensemble, après la
   * lecture des réglages ; le lecteur est prévenu même si elle échoue.
   */
  conversationRead(readerId: string, peerId: string): Promise<void> {
    return this.guarded('lecture', async () => {
      let shown = false;
      try {
        const [reader, peer] = await Promise.all([this.players.findById(readerId), this.players.findById(peerId)]);
        shown = readReceiptsShown(reader, peer);
      } finally {
        this.publish([readerId], { type: 'conversation', peerId });
        if (shown) this.publish([peerId], { type: 'conversation', peerId: readerId });
      }
    });
  }

  /**
   * « En train d'écrire » 1 à 1 : le pair seul, et seulement si le « Vu » est actif chez les
   * deux (comme sur Instagram). Rien n'est stocké ; la route répond `204` dans tous les cas,
   * sans attendre cette lecture, pour ne pas révéler le réglage de l'autre.
   */
  conversationTyping(authorId: string, peerId: string): Promise<void> {
    return this.guarded('en train d’écrire', async () => {
      const [author, peer] = await Promise.all([this.players.findById(authorId), this.players.findById(peerId)]);
      if (readReceiptsShown(author, peer)) this.publish([peerId], { type: 'typing', peerId: authorId });
    });
  }

  /**
   * Message, modification, suppression ou renommage dans un groupe : chaque membre actuel qui
   * voit l'auteur, auteur compris.
   */
  groupChanged(groupId: string, authorId: string): Promise<void> {
    return this.guarded('groupe', async () => {
      const recipients = await this.groups.signalRecipients(groupId, authorId);
      this.publish(recipients, { type: 'group', groupId });
    });
  }

  /** Création : `groups` à chaque membre qui voit le créateur, créateur compris. */
  groupCreated(groupId: string, creatorId: string): Promise<void> {
    return this.guarded('création de groupe', async () => {
      const recipients = await this.groups.signalRecipients(groupId, creatorId);
      this.publish(recipients, { type: 'groups' });
    });
  }

  /**
   * Ajout : `group` aux membres qui voient l'auteur de l'ajout (joueurs ajoutés compris), et
   * `groups` aux joueurs demandés qui sont maintenant membres et le voient.
   */
  membersAdded(groupId: string, requesterId: string, playerIds: readonly string[]): Promise<void> {
    return this.guarded('ajout au groupe', async () => {
      const recipients = await this.groups.signalRecipients(groupId, requesterId);
      this.publish(recipients, { type: 'group', groupId });
      const members = new Set(recipients);
      this.publish(playerIds.filter((id) => members.has(id)), { type: 'groups' });
    });
  }

  /**
   * Départ : `groups` au partant, puis `group` aux membres restants qui le voient (aucun si le
   * groupe a été supprimé avec son dernier membre).
   */
  memberLeft(groupId: string, leaverId: string): Promise<void> {
    return this.guarded('départ du groupe', async () => {
      this.publish([leaverId], { type: 'groups' });
      const recipients = await this.groups.signalRecipients(groupId, leaverId);
      this.publish(recipients, { type: 'group', groupId });
    });
  }

  /** Lecture dans un groupe : le lecteur seul (pas de « Vu » en groupe). */
  groupRead(readerId: string, groupId: string): void {
    this.publish([readerId], { type: 'group', groupId });
  }

  /**
   * « En train d'écrire » en groupe : les autres membres qui voient l'auteur, si le « Vu » est
   * actif chez l'auteur et chez chacun d'eux (`typingRecipients`, une requête). `false` si
   * l'auteur n'est pas membre (même contrôle que l'envoi : la route répond `404`) ; sinon la
   * route répond `204`, que le signal parte ou non. Rien n'est stocké.
   */
  async groupTyping(groupId: string, authorId: string): Promise<boolean> {
    const recipients = await this.groups.typingRecipients(groupId, authorId);
    if (recipients === null) return false;
    this.publish(recipients, { type: 'typing', groupId, playerId: authorId });
    return true;
  }

  private publish(playerIds: readonly string[], signal: MessageSignal): void {
    if (playerIds.length === 0) return;
    try {
      this.bus.publish(playerIds, signal);
    } catch (error) {
      this.logError('Publication d’un signal de messagerie impossible', error);
    }
  }

  /** Exécute une publication sans jamais rejeter : l'échec est journalisé. */
  private async guarded(label: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logError(`Signal de messagerie en temps réel non envoyé (${label})`, error);
    }
  }
}
