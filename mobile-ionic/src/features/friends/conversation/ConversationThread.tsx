import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  IonActionSheet,
  IonAlert,
  IonIcon,
  type ActionSheetButton,
} from "@ionic/react";
import {
  arrowDownOutline,
  checkmark,
  closeOutline,
  refreshOutline,
  send as sendIcon,
} from "ionicons/icons";
import { useToasts } from "../../../hooks/useToasts";
import ConversationMessage, {
  type BubbleNavigationKey,
} from "./ConversationMessage";
import PlayerAvatar from "../../../components/PlayerAvatar";
import type {
  ConversationAuthor,
  ConversationEntry,
  ConversationMessageEntry,
} from "./conversationEntry";
import { groupStarts, separatorFor } from "./conversationLayout";
import { copyText } from "./copyText";
import {
  excerpt,
  MESSAGE_ACTION_LABELS,
  messageActions,
  type MessageAction,
} from "./messageActions";
import { typingText } from "./typingText";
import type { ConversationThreadState } from "./useConversationThread";
import "./ConversationTyping.css";

/** Avatars superposés au plus devant la bulle « en train d’écrire ». */
const MAX_TYPING_AVATARS = 3;

/**
 * Bulle à trois points sous le dernier message, façon Instagram, précédée des avatars de ceux
 * qui écrivent (trois au plus, superposés ; aucun pour un membre introuvable). Décorative :
 * le texte est annoncé à part.
 */
function TypingBubble({
  authors,
}: {
  authors: readonly (ConversationAuthor | null)[];
}) {
  const shown = authors
    .filter((author): author is ConversationAuthor => author !== null)
    .slice(0, MAX_TYPING_AVATARS);

  return (
    <li
      className={`friend-chat-typing${shown.length === 0 ? " is-anonymous" : ""}`}
      aria-hidden="true"
    >
      {shown.length > 0 && (
        <span className="friend-chat-typing-avatars" data-count={shown.length}>
          {shown.map((author) => (
            <PlayerAvatar
              key={author.id}
              username={author.username}
              avatarUrl={author.avatarUrl}
              frame={author.frame}
              className="friend-chat-avatar"
            />
          ))}
        </span>
      )}
      <span className="friend-chat-typing-bubble">
        <span className="friend-chat-typing-dot" />
        <span className="friend-chat-typing-dot" />
        <span className="friend-chat-typing-dot" />
      </span>
    </li>
  );
}

/** Durée de la surbrillance d’un message cité retrouvé. */
const HIGHLIGHT_MS = 1600;

/** Durée de l’annonce « Message supprimé. » pour les lecteurs d’écran, rien n’étant affiché. */
const ANNOUNCEMENT_MS = 3000;
const REMOVED_ANNOUNCEMENT = "Message supprimé.";

/** Message supprimé par le joueur, dont la bulle peut avoir eu le focus. */
interface PendingRemoval {
  messageId: string;
  /** Bulle qui reprend le focus : la suivante, sinon la précédente. */
  neighbourId: string | null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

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
  /**
   * Joueur qui écrit, s’il est connu de l’écran (pair, membres du groupe) ; à défaut,
   * l’auteur de ses messages chargés, sinon « Un membre », sans avatar.
   */
  typingAuthor?: (playerId: string) => ConversationAuthor | null;
}

/**
 * Affichage d’une conversation ouverte, privée ou de groupe, façon Instagram : bulles
 * regroupées par auteur, repères centrés de date et d’heure, événements du groupe, « Vu »
 * sous mon dernier message, bouton des derniers messages et champ de saisie. Chaque bulle a
 * son menu (répondre, copier, modifier, supprimer) et se glisse vers la droite pour répondre.
 */
export default function ConversationThread<M extends { id: string }>({
  thread,
  myId,
  describe,
  historyLabel,
  empty,
  showAuthorNames = false,
  maxLength,
  typingAuthor,
}: ConversationThreadProps<M>) {
  const { page, readError, denied, sending, failed, sendError, draft } = thread;
  const { reply, editing } = thread;
  const { showToast } = useToasts();
  // Comme sur Instagram, un message supprimé disparaît sans trace. L’API ne les renvoie plus ;
  // une API antérieure les renvoyait avec un texte de remplacement.
  const entries = useMemo(
    () =>
      page
        ? page.messages
            .map(describe)
            .filter((entry) => entry.kind !== "message" || !entry.deleted)
        : [],
    [describe, page],
  );
  const startsGroup = useMemo(() => groupStarts(entries), [entries]);
  // Un groupe neuf ne contient que son événement de création : l'invitation reste affichée
  // tant que personne n'a écrit.
  const hasMessages = entries.some((entry) => entry.kind === "message");
  const loadedIds = useMemo(
    () => new Set(entries.map((entry) => entry.id)),
    [entries],
  );
  const typists = useMemo(() => {
    const authorOf = (playerId: string): ConversationAuthor | null => {
      const known = typingAuthor?.(playerId);
      if (known) return known;
      for (const entry of entries) {
        if (entry.kind === "message" && entry.author.id === playerId)
          return entry.author;
      }
      return null;
    };
    return thread.typing.filter((playerId) => playerId !== myId).map(authorOf);
  }, [entries, myId, thread.typing, typingAuthor]);
  const typingLabel = typingText(
    typists.map((author) => author?.username ?? null),
  );

  const menuHintId = useId();
  const contextId = useId();
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const [menuFor, setMenuFor] = useState<ConversationMessageEntry | null>(null);
  // Action choisie dans le menu, lancée une fois la feuille fermée : l'alerte de suppression
  // ouverte pendant sa fermeture resterait sous le piège à focus de la feuille.
  const chosenAction = useRef<MessageAction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const deleteConfirmed = useRef<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [rovingId, setRovingId] = useState<string | null>(null);
  const pendingRemoval = useRef<PendingRemoval | null>(null);
  const removing = useRef(false);
  const [announcement, setAnnouncement] = useState("");

  // Une seule bulle est atteinte par Tab : la dernière visitée, sinon la plus récente.
  const actionableIds = entries.flatMap((entry) =>
    entry.kind === "message" ? [entry.id] : [],
  );
  const tabbableId =
    rovingId && actionableIds.includes(rovingId)
      ? rovingId
      : (actionableIds.at(-1) ?? null);

  useEffect(() => {
    if (focusRequest === 0) return;
    const field = draftRef.current;
    if (!field) return;
    field.focus();
    const end = field.value.length;
    field.setSelectionRange(end, end);
  }, [focusRequest]);

  useEffect(() => {
    if (!highlightId) return;
    const timer = window.setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightId]);

  useEffect(() => {
    if (!announcement) return;
    const timer = window.setTimeout(() => setAnnouncement(""), ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  }, [announcement]);

  // La bulle supprimée disparaît avec le focus qu’elle avait peut-être (clavier, lecteur
  // d’écran) : il passe à sa voisine au lieu de retomber au début de la page.
  useEffect(() => {
    const removal = pendingRemoval.current;
    if (!removal || loadedIds.has(removal.messageId)) return;
    pendingRemoval.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const lines =
      thread.scrollRef.current?.querySelectorAll<HTMLElement>(
        "[data-message-id]",
      ) ?? [];
    Array.from(lines)
      .find((line) => line.dataset.messageId === removal.neighbourId)
      ?.querySelector<HTMLElement>("[data-message-actions]")
      ?.focus({ preventScroll: true });
  }, [loadedIds, thread.scrollRef]);

  const focusDraft = () => setFocusRequest((count) => count + 1);

  function authorName(entry: ConversationMessageEntry): string {
    return entry.author.id === myId ? "Toi" : entry.author.username;
  }

  function startReply(entry: ConversationMessageEntry): void {
    if (sending) return;
    thread.startReply({
      id: entry.id,
      authorName: authorName(entry),
      text: entry.text,
    });
    focusDraft();
  }

  async function copy(entry: ConversationMessageEntry): Promise<void> {
    const copied = await copyText(entry.text);
    showToast(
      copied
        ? { message: "Message copié.", tone: "info" }
        : { message: "Impossible de copier le message.", tone: "error" },
    );
  }

  function lineOf(messageId: string): HTMLElement | null {
    const lines =
      thread.scrollRef.current?.querySelectorAll<HTMLElement>(
        "[data-message-id]",
      ) ?? [];
    return (
      Array.from(lines).find((line) => line.dataset.messageId === messageId) ??
      null
    );
  }

  /** Ramène au message cité, s'il est chargé, et le met brièvement en valeur. */
  function jumpTo(messageId: string): void {
    const line = lineOf(messageId);
    if (!line) return;
    line.scrollIntoView?.({
      block: "center",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    line
      .querySelector<HTMLElement>("[data-message-actions]")
      ?.focus({ preventScroll: true });
    setHighlightId(messageId);
  }

  /** Supprime le message ; sa bulle disparaît et le lecteur d’écran l’annonce. */
  async function removeMessage(messageId: string): Promise<void> {
    // Une suppression à la fois, comme le hook : une seconde, refusée par lui, remplacerait
    // le repère de la première.
    if (removing.current) return;
    removing.current = true;
    const index = actionableIds.indexOf(messageId);
    // Le repère reste jusqu’à la disparition de la bulle, même après un refus : un message
    // déjà supprimé ailleurs (MESSAGE_NOT_FOUND) disparaît à la relecture qui suit.
    pendingRemoval.current = {
      messageId,
      neighbourId: actionableIds[index + 1] ?? actionableIds[index - 1] ?? null,
    };
    try {
      if (await thread.remove(messageId)) {
        // Un espace final distingue deux annonces de suite : un texte identique ne serait pas
        // relu par le lecteur d’écran.
        setAnnouncement((current) =>
          current === REMOVED_ANNOUNCEMENT
            ? `${REMOVED_ANNOUNCEMENT} `
            : REMOVED_ANNOUNCEMENT,
        );
      }
    } finally {
      removing.current = false;
    }
  }

  function runAction(
    action: MessageAction,
    entry: ConversationMessageEntry,
  ): void {
    switch (action) {
      case "reply":
        startReply(entry);
        return;
      case "copy":
        void copy(entry);
        return;
      case "quote":
        if (entry.replyTo) jumpTo(entry.replyTo.id);
        return;
      case "edit":
        thread.startEdit({ id: entry.id, text: entry.text });
        focusDraft();
        return;
      case "delete":
        setDeleteTarget(entry.id);
        return;
    }
  }

  function openMenu(entry: ConversationMessageEntry): void {
    if (menuFor || deleteTarget) return;
    setMenuFor(entry);
  }

  /** Flèches, Début et Fin passent d'une bulle à l'autre de l'historique. */
  function navigate(from: HTMLElement, key: BubbleNavigationKey): void {
    const bubbles = Array.from(
      thread.scrollRef.current?.querySelectorAll<HTMLElement>(
        "[data-message-actions]",
      ) ?? [],
    );
    const index = bubbles.indexOf(from);
    const next =
      key === "Home"
        ? bubbles[0]
        : key === "End"
          ? bubbles.at(-1)
          : bubbles[index + (key === "ArrowUp" ? -1 : 1)];
    next?.focus();
  }

  const menuButtons: ActionSheetButton[] = menuFor
    ? [
        ...messageActions(menuFor, {
          mine: menuFor.author.id === myId,
          quoteLoaded:
            menuFor.replyTo !== null && loadedIds.has(menuFor.replyTo.id),
          now: Date.now(),
        }).map((action): ActionSheetButton => ({
          text: MESSAGE_ACTION_LABELS[action],
          role: action === "delete" ? "destructive" : undefined,
          handler: () => {
            chosenAction.current = action;
          },
        })),
        { text: "Annuler", role: "cancel" },
      ]
    : [];

  /**
   * Toucher un bouton du champ (envoi, annulation) n’en retire pas le focus : le clavier
   * mobile reste ouvert, comme sur Instagram. Le clic part quand même.
   */
  function keepDraftFocus(event: PointerEvent<HTMLButtonElement>): void {
    event.preventDefault();
  }

  function submitForm(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void thread.send();
  }

  /** Quitte la modification, ou la réponse, et garde le focus dans le champ. */
  function cancelContext(): void {
    if (editing) thread.cancelEdit();
    else thread.cancelReply();
    focusDraft();
  }

  /** Entrée envoie ; Maj+Entrée va à la ligne ; Échap quitte la modification ou la réponse. */
  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Escape" && (editing || reply) && !sending) {
      event.preventDefault();
      cancelContext();
      return;
    }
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
      {page && entries.length === 0 && typingLabel && (
        <ol className="friend-chat-history friend-chat-typing-alone">
          <TypingBubble authors={typists} />
        </ol>
      )}
      {/* Toujours montée : seule l’apparition (ou un changement de joueurs) est annoncée,
          jamais chaque signal reçu. */}
      <p className="sq-visually-hidden" role="status">
        {typingLabel ?? ""}
      </p>
      <p className="sq-visually-hidden" role="status">
        {announcement}
      </p>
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
              const groupClasses = `${startOfGroup ? " friend-chat-group-start" : ""}${
                endOfGroup ? " friend-chat-group-end" : ""
              }`;

              return (
                <Fragment key={entry.id}>
                  {separatorItem}
                  <ConversationMessage
                    entry={entry}
                    myId={myId}
                    groupClasses={groupClasses.trim()}
                    showAvatar={!mine && endOfGroup}
                    showAuthor={showAuthorNames && !mine && startOfGroup}
                    // « Vu » sous mon dernier message seulement, quand c'est le dernier de la conversation.
                    seen={mine && !next && entry.seen === true}
                    tabbable={entry.id === tabbableId}
                    highlighted={entry.id === highlightId}
                    quoteLoaded={
                      entry.replyTo !== null && loadedIds.has(entry.replyTo.id)
                    }
                    menuHintId={menuHintId}
                    onOpenMenu={openMenu}
                    onReply={startReply}
                    onJumpToQuote={jumpTo}
                    onFocusBubble={setRovingId}
                    onNavigate={navigate}
                  />
                </Fragment>
              );
            })}
            {typingLabel && <TypingBubble authors={typists} />}
          </ol>
          <p id={menuHintId} className="sq-visually-hidden">
            Entrée ou appui long pour les options du message.
          </p>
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
          {(editing || reply) && (
            <div className="friend-chat-compose-context" id={contextId}>
              <div className="friend-chat-compose-context-copy">
                <p className="friend-chat-compose-context-title">
                  {editing
                    ? "Modification du message"
                    : `Réponse à ${reply?.authorName ?? ""}`}
                </p>
                <p className="friend-chat-compose-context-text">
                  {excerpt(editing?.text ?? reply?.text ?? "")}
                </p>
              </div>
              <button
                className="friend-chat-compose-context-cancel"
                type="button"
                aria-label={
                  editing ? "Annuler la modification" : "Annuler la réponse"
                }
                disabled={sending}
                onPointerDown={keepDraftFocus}
                onClick={cancelContext}
              >
                <IonIcon icon={closeOutline} aria-hidden="true" />
              </button>
            </div>
          )}
          <div className="friend-chat-compose-row">
            <label className="sq-visually-hidden" htmlFor="friend-chat-draft">
              Ton message
            </label>
            <textarea
              ref={draftRef}
              id="friend-chat-draft"
              aria-describedby={editing || reply ? contextId : undefined}
              maxLength={maxLength}
              rows={1}
              enterKeyHint="send"
              // Ni désactivé (perte du focus) ni en lecture seule pendant l’envoi : Chrome pour
              // Android referme le clavier dans les deux cas. Le texte tapé entre-temps reste.
              value={draft}
              placeholder="Écrire un message…"
              onKeyDown={sendOnEnter}
              onChange={(event) => thread.changeDraft(event.target.value)}
            />
            <button
              className="friend-chat-send"
              type="submit"
              onPointerDown={keepDraftFocus}
              aria-label={
                sending
                  ? editing
                    ? "Enregistrement en cours"
                    : "Envoi en cours"
                  : editing
                    ? "Enregistrer la modification"
                    : failed
                      ? "Réessayer l’envoi"
                      : "Envoyer"
              }
              disabled={sending || !draft.trim()}
            >
              <IonIcon
                icon={editing ? checkmark : failed ? refreshOutline : sendIcon}
                aria-hidden="true"
              />
            </button>
          </div>
        </form>
      )}
      {/* Toujours montées : démontées pendant leur fermeture, elles n'émettraient jamais
          leur DidDismiss, que ToastHost attend pour réafficher les toasts. */}
      <IonActionSheet
        isOpen={menuFor !== null}
        header="Options du message"
        subHeader={menuFor ? excerpt(menuFor.text, 80) : undefined}
        buttons={menuButtons}
        onDidDismiss={() => {
          const action = chosenAction.current;
          const entry = menuFor;
          chosenAction.current = null;
          setMenuFor(null);
          if (action && entry) runAction(action, entry);
        }}
      />
      <IonAlert
        isOpen={deleteTarget !== null}
        header="Supprimer ce message pour tout le monde ?"
        message="Ce message disparaîtra pour toi et pour les autres membres de la conversation."
        buttons={[
          { text: "Annuler", role: "cancel" },
          {
            text: "Supprimer",
            role: "destructive",
            handler: () => {
              deleteConfirmed.current = deleteTarget;
            },
          },
        ]}
        onDidDismiss={() => {
          const messageId = deleteConfirmed.current;
          deleteConfirmed.current = null;
          setDeleteTarget(null);
          if (messageId) void removeMessage(messageId);
        }}
      />
    </main>
  );
}
