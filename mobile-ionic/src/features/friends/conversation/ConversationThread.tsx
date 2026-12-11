import {
  Fragment,
  useMemo,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { IonIcon } from "@ionic/react";
import {
  arrowDownOutline,
  refreshOutline,
  send as sendIcon,
} from "ionicons/icons";
import PlayerAvatar from "../../../components/PlayerAvatar";
import type { ConversationEntry } from "./conversationEntry";
import { groupStarts, separatorFor, timeFormat } from "./conversationLayout";
import type { ConversationThreadState } from "./useConversationThread";

export interface ConversationThreadProps<M extends { id: string }> {
  thread: ConversationThreadState<M>;
  myId: string;
  /** Traduit un message de l’API en ligne de l’historique. */
  describe: (message: M) => ConversationEntry;
  /** Nom accessible de la liste des messages. */
  historyLabel: string;
  /** Contenu de l’état vide, avant le premier message. */
  empty: ReactNode;
  /** Groupe : le pseudo de l’auteur s’affiche au-dessus de ses bulles reçues. */
  showAuthorNames?: boolean;
  maxLength: number;
}

/**
 * Affichage d’une conversation ouverte, privée ou de groupe, façon Instagram : bulles
 * regroupées par auteur, repères centrés de date et d’heure, événements du groupe, « Vu »
 * sous mon dernier message, bouton des derniers messages et champ de saisie.
 */
export default function ConversationThread<M extends { id: string }>({
  thread,
  myId,
  describe,
  historyLabel,
  empty,
  showAuthorNames = false,
  maxLength,
}: ConversationThreadProps<M>) {
  const { page, readError, denied, sending, failed, sendError, draft } = thread;
  const entries = useMemo(
    () => (page ? page.messages.map(describe) : []),
    [describe, page],
  );
  const startsGroup = useMemo(() => groupStarts(entries), [entries]);
  // Un groupe neuf ne contient que son événement de création : l'invitation reste affichée
  // tant que personne n'a écrit.
  const hasMessages = entries.some((entry) => entry.kind === "message");

  function submitForm(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void thread.send();
  }

  /** Entrée envoie ; Maj+Entrée va à la ligne. */
  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== "Enter" || event.shiftKey) return;
    // Pendant une saisie composée (accent, clavier asiatique), Entrée valide le caractère.
    // Safari signale la fin de composition par le code 229 au lieu de isComposing.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    // Touche maintenue : seul le premier appui envoie, et les répétitions n'ajoutent pas de ligne.
    if (event.repeat) return;
    void thread.send();
  }

  return (
    <main className="friend-chat">
      {!page && !readError && (
        <div className="friend-detail-status">
          <p role="status">Chargement des messages…</p>
          <div className="sq-skeleton sq-skeleton-heading" aria-hidden="true" />
        </div>
      )}
      {readError && (
        <div className="friend-chat-error">
          <p role="alert">{readError}</p>
          <button
            className="friend-chat-button"
            type="button"
            onClick={() => void thread.load()}
          >
            Réessayer
          </button>
        </div>
      )}
      {page && !hasMessages && <div className="friend-chat-empty">{empty}</div>}
      {page && entries.length > 0 && (
        <div
          ref={thread.scrollRef}
          className="friend-chat-scroll"
          onScroll={thread.trackScroll}
        >
          <ol className="friend-chat-history" aria-label={historyLabel}>
            {page.nextCursor && (
              <li className="friend-chat-date" role="presentation">
                <button
                  className="friend-chat-button"
                  type="button"
                  disabled={thread.paging}
                  onClick={() => void thread.load(page.nextCursor ?? undefined)}
                >
                  Messages précédents
                </button>
              </li>
            )}
            {entries.map((entry, index) => {
              const previous = entries[index - 1];
              const next = entries[index + 1];
              const separator = separatorFor(previous, entry);
              const separatorItem = separator && (
                <li
                  className="friend-chat-date"
                  role="presentation"
                  // L’heure seule redirait celle que chaque message lit déjà aux
                  // lecteurs d’écran ; le repère d’un nouveau jour, lui, reste lu.
                  aria-hidden={separator.newDay ? undefined : true}
                >
                  <time dateTime={entry.createdAt}>{separator.text}</time>
                </li>
              );

              if (entry.kind === "event") {
                return (
                  <Fragment key={entry.id}>
                    {separatorItem}
                    <li className="friend-chat-event">{entry.text}</li>
                  </Fragment>
                );
              }

              const startOfGroup = startsGroup[index];
              const endOfGroup =
                !next || next.kind === "event" || startsGroup[index + 1];
              const mine = entry.author.id === myId;
              // « Vu » sous mon dernier message seulement, quand c'est le dernier de la conversation.
              const seen = mine && !next && entry.seen === true;
              const groupClasses = `${startOfGroup ? " friend-chat-group-start" : ""}${
                endOfGroup ? " friend-chat-group-end" : ""
              }`;
              const visibleAuthor = showAuthorNames && !mine && startOfGroup;

              return (
                <Fragment key={entry.id}>
                  {separatorItem}
                  <li
                    data-message-side={mine ? "own" : "received"}
                    className={`friend-chat-message${groupClasses}`}
                  >
                    {!mine && endOfGroup && (
                      <PlayerAvatar
                        username={entry.author.username}
                        avatarUrl={entry.author.avatarUrl}
                        frame={entry.author.frame}
                        className="friend-chat-avatar"
                      />
                    )}
                    <div className="friend-chat-message-copy">
                      {/* Comme sur Instagram, ni nom ni heure sous les bulles : les lecteurs
                          d'écran les lisent pour chaque message. En groupe, le pseudo s'affiche
                          au-dessus de la première bulle reçue de chaque groupe. */}
                      <span
                        className={
                          visibleAuthor
                            ? "friend-chat-author"
                            : "sq-visually-hidden"
                        }
                      >
                        {mine ? "Toi" : entry.author.username}
                      </span>
                      <p className="friend-chat-bubble">{entry.text}</p>
                      <time
                        className="sq-visually-hidden"
                        dateTime={entry.createdAt}
                      >
                        {timeFormat.format(new Date(entry.createdAt))}
                      </time>
                      {seen && <span className="friend-chat-seen">Vu</span>}
                    </div>
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </div>
      )}
      {page && !thread.atBottom && (
        <button
          className="friend-chat-button friend-chat-jump"
          type="button"
          onClick={thread.jumpToLatest}
        >
          <IonIcon icon={arrowDownOutline} aria-hidden="true" />
          Derniers messages
        </button>
      )}
      {page && !denied && (
        <form className="friend-chat-compose" onSubmit={submitForm}>
          {sendError && (
            <p className="friend-chat-error" role="alert">
              {sendError}
            </p>
          )}
          <div className="friend-chat-compose-row">
            <label className="sq-visually-hidden" htmlFor="friend-chat-draft">
              Ton message
            </label>
            <textarea
              id="friend-chat-draft"
              maxLength={maxLength}
              rows={1}
              enterKeyHint="send"
              // Lecture seule plutôt que désactivé : le champ garde le focus et le clavier reste ouvert.
              readOnly={sending}
              value={draft}
              placeholder="Écrire un message…"
              onKeyDown={sendOnEnter}
              onChange={(event) => thread.changeDraft(event.target.value)}
            />
            <button
              className="friend-chat-send"
              type="submit"
              aria-label={
                sending
                  ? "Envoi en cours"
                  : failed
                    ? "Réessayer l’envoi"
                    : "Envoyer"
              }
              disabled={sending || !draft.trim()}
            >
              <IonIcon
                icon={failed ? refreshOutline : sendIcon}
                aria-hidden="true"
              />
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
