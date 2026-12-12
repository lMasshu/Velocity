import { IonIcon } from "@ionic/react";
import { arrowUndoOutline } from "ionicons/icons";
import {
  useRef,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import PlayerAvatar from "../../../components/PlayerAvatar";
import type { ConversationMessageEntry } from "./conversationEntry";
import { timeFormat } from "./conversationLayout";
import { quoteText, replyLabel } from "./messageActions";
import { useMessageGestures } from "./useMessageGestures";

/** Touches qui déplacent le focus d’une bulle à l’autre (un seul arrêt de tabulation). */
export type BubbleNavigationKey = "ArrowUp" | "ArrowDown" | "Home" | "End";

function isNavigationKey(key: string): key is BubbleNavigationKey {
  return (
    key === "ArrowUp" || key === "ArrowDown" || key === "Home" || key === "End"
  );
}

export interface ConversationMessageProps {
  entry: ConversationMessageEntry;
  myId: string;
  /** Classes de début et de fin de groupe de bulles. */
  groupClasses: string;
  /** Avatar de l’auteur, à la dernière bulle reçue d’un groupe. */
  showAvatar: boolean;
  /** Pseudo affiché au-dessus de la bulle (groupe, première bulle reçue). */
  showAuthor: boolean;
  seen: boolean;
  /** Bulle qui porte l’arrêt de tabulation de l’historique. */
  tabbable: boolean;
  /** Surbrillance brève après un retour vers ce message cité. */
  highlighted: boolean;
  /** Le message cité est chargé : la citation y ramène. */
  quoteLoaded: boolean;
  /** Identifiant du texte masqué qui explique comment ouvrir le menu. */
  menuHintId: string;
  onOpenMenu: (entry: ConversationMessageEntry) => void;
  onReply: (entry: ConversationMessageEntry) => void;
  onJumpToQuote: (messageId: string) => void;
  onFocusBubble: (messageId: string) => void;
  onNavigate: (from: HTMLElement, key: BubbleNavigationKey) => void;
}

/**
 * Bulle d’un message, avec sa citation, la mention « Modifié » au-dessus, comme sur Instagram,
 * et « Vu ». Son menu s’ouvre par appui long, clic droit ou clavier (Entrée, Espace, touche
 * Menu, Maj+F10) ; glisser la bulle vers la droite répond. Un message supprimé n’est jamais
 * affiché : il disparaît de l’historique.
 */
export default function ConversationMessage({
  entry,
  myId,
  groupClasses,
  showAvatar,
  showAuthor,
  seen,
  tabbable,
  highlighted,
  quoteLoaded,
  menuHintId,
  onOpenMenu,
  onReply,
  onJumpToQuote,
  onFocusBubble,
  onNavigate,
}: ConversationMessageProps) {
  const lineRef = useRef<HTMLLIElement>(null);
  const mine = entry.author.id === myId;
  const gestures = useMessageGestures({
    lineRef,
    onLongPress: () => onOpenMenu(entry),
    onSwipe: () => onReply(entry),
  });
  const quote = entry.replyTo;
  const canJump =
    quote !== null && quoteLoaded && quote.state !== "unavailable";

  function openWithKeyboard(event: KeyboardEvent<HTMLParagraphElement>): void {
    const opens =
      event.key === "Enter" ||
      event.key === " " ||
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey);
    if (opens) {
      event.preventDefault();
      onOpenMenu(entry);
      return;
    }
    if (isNavigationKey(event.key)) {
      event.preventDefault();
      onNavigate(event.currentTarget, event.key);
    }
  }

  /** Activation par un lecteur d’écran (clic sans pointeur) : ouvre le menu. */
  function openWithAssistiveTechnology(
    event: ReactMouseEvent<HTMLParagraphElement>,
  ): void {
    if (event.detail === 0) onOpenMenu(entry);
  }

  const lineClasses = [
    "friend-chat-message",
    groupClasses,
    highlighted ? "friend-chat-message-highlight" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      ref={lineRef}
      data-message-side={mine ? "own" : "received"}
      data-message-id={entry.id}
      className={lineClasses}
    >
      {showAvatar && (
        <PlayerAvatar
          username={entry.author.username}
          avatarUrl={entry.author.avatarUrl}
          frame={entry.author.frame}
          className="friend-chat-avatar"
        />
      )}
      <div className="friend-chat-message-copy" {...gestures}>
        <span className="friend-chat-swipe-hint" aria-hidden="true">
          <IonIcon icon={arrowUndoOutline} />
        </span>
        {/* Comme sur Instagram, ni nom ni heure sous les bulles : les lecteurs d'écran les
            lisent pour chaque message. En groupe, le pseudo s'affiche au-dessus de la première
            bulle reçue de chaque groupe, sauf sur une réponse, dont la citation le nomme. */}
        <span
          className={
            showAuthor && !quote ? "friend-chat-author" : "sq-visually-hidden"
          }
        >
          {mine ? "Toi" : entry.author.username}
        </span>
        {entry.edited && <span className="friend-chat-edited">Modifié</span>}
        {quote && (
          <div
            className={`friend-chat-quote${canJump ? " friend-chat-quote-link" : ""}`}
            data-quote-state={quote.state}
            // Le menu du message offre « Voir le message cité » au clavier.
            onClick={canJump ? () => onJumpToQuote(quote.id) : undefined}
          >
            <span className="friend-chat-quote-label">
              {replyLabel(entry, quote, myId)}
            </span>
            <span className="friend-chat-quote-text">{quoteText(quote)}</span>
          </div>
        )}
        <p
          className="friend-chat-bubble"
          role="button"
          tabIndex={tabbable ? 0 : -1}
          aria-haspopup="dialog"
          aria-describedby={menuHintId}
          data-message-actions=""
          onKeyDown={openWithKeyboard}
          onClick={openWithAssistiveTechnology}
          onFocus={() => onFocusBubble(entry.id)}
        >
          {entry.text}
        </p>
        <time className="sq-visually-hidden" dateTime={entry.createdAt}>
          {timeFormat.format(new Date(entry.createdAt))}
        </time>
        {seen && <span className="friend-chat-seen">Vu</span>}
      </div>
    </li>
  );
}
