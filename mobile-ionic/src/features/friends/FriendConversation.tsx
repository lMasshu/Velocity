import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { IonIcon } from "@ionic/react";
import {
  arrowDownOutline,
  refreshOutline,
  send as sendIcon,
} from "ionicons/icons";
import { useMessageUnread } from "../../data/messageUnread";
import { pushMessageEvent, type PushMessage } from "../../services/androidPush";
import {
  ApiError,
  apiClient,
  type PrivateMessagePageDto,
  type PublicPlayerDto,
} from "../../services/apiClient";
import PlayerAvatar from "../../components/PlayerAvatar";

const REFRESH_MS = 5000;
const MAX_TEXT_LENGTH = 2000;
const timeFormat = new Intl.DateTimeFormat("fr-FR", {
  timeStyle: "short",
});
// « 9 décembre 2026 à 18:19 »
const dayTimeFormat = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeStyle: "short",
});

const NOT_MUTUAL = "Il faut vous suivre mutuellement pour discuter.";
// Joueur inconnu, bloqué ou sanctionné : le serveur ne dit pas lequel, l’écran non plus.
const UNAVAILABLE = "Cette conversation n’est plus disponible.";

type Submission = { clientMessageId: string; text: string };

/**
 * Durée d’un groupe, mesurée depuis son premier message : au-delà, le message suivant du même
 * joueur ouvre un nouveau groupe, séparé par un espace et terminé par l’avatar reçu. Mesurée
 * d’un message au suivant, une suite d’écarts courts (2 puis 3 minutes) formait un seul bloc
 * sans limite de durée.
 */
const GROUP_GAP_MS = 5 * 60 * 1000;
/**
 * Pause après laquelle l'heure s'affiche, centrée, au-dessus du message qui la suit. Aucune
 * heure n'apparaît sous les bulles : avec une heure de seuil, un silence de 34 minutes ne
 * laissait rien lire.
 */
const LONG_PAUSE_MS = 15 * 60 * 1000;

type MessageTiming = { senderId: string; createdAt: string };
type Separator = { text: string; newDay: boolean };

function sameDay(a: MessageTiming, b: MessageTiming): boolean {
  return (
    new Date(a.createdAt).toDateString() ===
    new Date(b.createdAt).toDateString()
  );
}

/**
 * Repère centré au-dessus de `message`, comme sur Instagram : la date et l’heure au premier
 * message d’un jour, l’heure seule après une longue pause, rien sinon.
 */
function separatorFor(
  previous: MessageTiming | undefined,
  message: MessageTiming,
): Separator | null {
  const date = new Date(message.createdAt);
  if (!previous || !sameDay(previous, message))
    return { text: dayTimeFormat.format(date), newDay: true };
  const pause = Date.parse(message.createdAt) - Date.parse(previous.createdAt);
  return pause >= LONG_PAUSE_MS
    ? { text: timeFormat.format(date), newDay: false }
    : null;
}

/**
 * Pour chaque message, s’il ouvre un groupe : un groupe réunit les messages d’un même auteur,
 * le même jour, envoyés au plus `GROUP_GAP_MS` après le premier d’entre eux.
 */
function groupStarts(messages: readonly MessageTiming[]): boolean[] {
  let first: MessageTiming | undefined;
  return messages.map((message) => {
    const opens =
      !first ||
      first.senderId !== message.senderId ||
      !sameDay(first, message) ||
      Date.parse(message.createdAt) - Date.parse(first.createdAt) >
        GROUP_GAP_MS;
    if (opens) first = message;
    return opens;
  });
}

/** Texte d’un refus durable du serveur, ou null quand l’erreur mérite un nouvel essai. */
function refusalMessage(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 403) return NOT_MUTUAL;
  if (error.status === 404) return UNAVAILABLE;
  return null;
}

function mergeLatest(
  previous: PrivateMessagePageDto | null,
  latest: PrivateMessagePageDto,
): PrivateMessagePageDto {
  if (!previous) return latest;
  const overlap = previous.messages.findIndex(
    (message) => message.id === latest.messages[0]?.id,
  );
  if (overlap < 0) return latest;
  return {
    messages: [...previous.messages.slice(0, overlap), ...latest.messages],
    nextCursor: previous.nextCursor,
  };
}

export default function FriendConversation({
  peer,
  myId,
}: {
  peer: PublicPlayerDto;
  myId: string;
}) {
  const { refreshUnread } = useMessageUnread();
  const [page, setPage] = useState<PrivateMessagePageDto | null>(null);
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState<Submission | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [sending, setSending] = useState(false);
  const [paging, setPaging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const readRequest = useRef<AbortController | null>(null);
  const pushRefreshPending = useRef(false);
  const sendRequest = useRef<AbortController | null>(null);
  const readMarker = useRef<AbortController | null>(null);
  const lastRead = useRef<string | null>(null);
  const history = useRef<HTMLDivElement>(null);
  const previousScroll = useRef<{ height: number; top: number } | null>(null);
  /** Copie de `atBottom` pour l'observateur de taille, créé une seule fois. */
  const atBottomRef = useRef(true);

  const deny = useCallback((message: string) => {
    setPage(null);
    setDenied(true);
    setSendError(null);
    setReadError(message);
  }, []);

  const load = useCallback(
    async (before?: string): Promise<void> => {
      if (readRequest.current) return;
      const controller = new AbortController();
      readRequest.current = controller;
      if (before) setPaging(true);
      try {
        const incoming = await apiClient.getPrivateMessages(
          peer.id,
          before,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (before && history.current) {
          previousScroll.current = {
            height: history.current.scrollHeight,
            top: history.current.scrollTop,
          };
        }
        setPage((current) =>
          before && current
            ? {
                messages: [...incoming.messages, ...current.messages],
                nextCursor: incoming.nextCursor,
              }
            : mergeLatest(current, incoming),
        );
        setReadError(null);
        setDenied(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        const refusal = refusalMessage(error);
        if (refusal) deny(refusal);
        else setReadError("Impossible de charger les messages. Réessaie.");
      } finally {
        if (readRequest.current === controller) {
          readRequest.current = null;
          if (before) setPaging(false);
          if (pushRefreshPending.current) {
            pushRefreshPending.current = false;
            void load();
          }
        }
      }
    },
    [deny, peer.id],
  );

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void load();
    };
    const pushRefresh = (event: Event) => {
      if (
        document.hidden ||
        (event as CustomEvent<PushMessage>).detail.peerId !== peer.id
      )
        return;
      if (readRequest.current) pushRefreshPending.current = true;
      else void load();
    };
    void load();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener(pushMessageEvent, pushRefresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener(pushMessageEvent, pushRefresh);
      pushRefreshPending.current = false;
      readRequest.current?.abort();
      readRequest.current = null;
      sendRequest.current?.abort();
      sendRequest.current = null;
      readMarker.current?.abort();
      readMarker.current = null;
    };
  }, [load, peer.id]);

  const latestId = page?.messages.at(-1)?.id;
  useLayoutEffect(() => {
    const scroller = history.current;
    if (!scroller) return;
    const previous = previousScroll.current;
    if (previous) {
      scroller.scrollTop =
        previous.top + scroller.scrollHeight - previous.height;
      previousScroll.current = null;
    } else if (atBottom) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [page, atBottom]);

  useLayoutEffect(() => {
    atBottomRef.current = atBottom;
  }, [atBottom]);

  // Le clavier rétrécit la zone des messages sans la faire défiler : sans ce recalage, les
  // derniers messages passeraient sous le champ de saisie. Un historique remonté reste en place.
  // Installé avant l'affichage, dans le même rendu que la zone : aucun redimensionnement n'échappe.
  const hasHistory = (page?.messages.length ?? 0) > 0;
  useLayoutEffect(() => {
    const scroller = history.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [hasHistory]);

  useEffect(() => {
    if (
      !latestId ||
      !atBottom ||
      document.hidden ||
      lastRead.current === latestId ||
      readMarker.current
    )
      return;
    const controller = new AbortController();
    readMarker.current = controller;
    void apiClient
      .markPrivateMessagesRead(peer.id, latestId, controller.signal)
      .then(() => {
        if (controller.signal.aborted) return;
        lastRead.current = latestId;
        refreshUnread();
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // Ici, un 404 peut ne viser que le message : le prochain chargement dira si le joueur a disparu.
        if (error instanceof ApiError && error.status === 403) deny(NOT_MUTUAL);
      })
      .finally(() => {
        if (readMarker.current === controller) readMarker.current = null;
      });
  }, [atBottom, deny, latestId, page, peer.id, refreshUnread]);

  function trackScroll(): void {
    const scroller = history.current;
    if (!scroller) return;
    setAtBottom(
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 48,
    );
  }

  function submitForm(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void send();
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
    void send();
  }

  async function send(): Promise<void> {
    const text = draft.trim();
    // `sending` couvre l'instant entre la réponse et l'affichage du champ vidé : ce rendu voit
    // encore l'ancien texte alors que `sendRequest` est déjà libéré.
    if (!text || denied || sending || sendRequest.current) return;

    const submission = failed ?? { clientMessageId: crypto.randomUUID(), text };
    const controller = new AbortController();
    sendRequest.current = controller;
    setSending(true);
    setSendError(null);
    try {
      await apiClient.sendPrivateMessage(
        peer.id,
        submission,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setDraft("");
      setFailed(null);
      setAtBottom(true);
      readRequest.current?.abort();
      readRequest.current = null;
      setPaging(false);
      void load();
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailed(submission);
      const refusal = refusalMessage(error);
      if (refusal) {
        readRequest.current?.abort();
        readRequest.current = null;
        setPaging(false);
        deny(refusal);
      } else {
        setSendError("Message non confirmé. Réessaie l’envoi.");
      }
    } finally {
      if (sendRequest.current === controller) {
        sendRequest.current = null;
        setSending(false);
      }
    }
  }

  const startsGroup = useMemo(() => groupStarts(page?.messages ?? []), [page]);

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
            onClick={() => void load()}
          >
            Réessayer
          </button>
        </div>
      )}
      {page && page.messages.length === 0 && (
        <div className="friend-chat-empty">
          <PlayerAvatar
            username={peer.username}
            avatarUrl={peer.avatarUrl}
            frame={peer.equippedFrame}
            className="friend-detail-avatar"
          />
          <p>Écris un premier message à {peer.username}.</p>
        </div>
      )}
      {page && page.messages.length > 0 && (
        <div
          ref={history}
          className="friend-chat-scroll"
          onScroll={trackScroll}
        >
          <ol
            className="friend-chat-history"
            aria-label="Messages de la conversation"
          >
            {page.nextCursor && (
              <li className="friend-chat-date" role="presentation">
                <button
                  className="friend-chat-button"
                  type="button"
                  disabled={paging}
                  onClick={() => void load(page.nextCursor ?? undefined)}
                >
                  Messages précédents
                </button>
              </li>
            )}
            {page.messages.map((message, index) => {
              const previous = page.messages[index - 1];
              const next = page.messages[index + 1];
              const separator = separatorFor(previous, message);
              const startOfGroup = startsGroup[index];
              const endOfGroup = !next || startsGroup[index + 1];
              const mine = message.senderId === myId;
              // « Vu » sous mon dernier message seulement, quand c'est le dernier de la conversation.
              const seen = mine && !next && message.seen === true;
              const groupClasses = `${startOfGroup ? " friend-chat-group-start" : ""}${
                endOfGroup ? " friend-chat-group-end" : ""
              }`;

              return (
                <Fragment key={message.id}>
                  {separator && (
                    <li
                      className="friend-chat-date"
                      role="presentation"
                      // L’heure seule redirait celle que chaque message lit déjà aux
                      // lecteurs d’écran ; le repère d’un nouveau jour, lui, reste lu.
                      aria-hidden={separator.newDay ? undefined : true}
                    >
                      <time dateTime={message.createdAt}>{separator.text}</time>
                    </li>
                  )}
                  <li
                    data-message-side={mine ? "own" : "received"}
                    className={`friend-chat-message${groupClasses}`}
                  >
                    {!mine && endOfGroup && (
                      <PlayerAvatar
                        username={peer.username}
                        avatarUrl={peer.avatarUrl}
                        frame={peer.equippedFrame}
                        className="friend-chat-avatar"
                      />
                    )}
                    <div className="friend-chat-message-copy">
                      {/* Comme sur Instagram, ni nom ni heure sous les bulles : les lecteurs
                          d'écran les lisent pour chaque message. */}
                      <span className="sq-visually-hidden">
                        {mine ? "Toi" : peer.username}
                      </span>
                      <p className="friend-chat-bubble">{message.text}</p>
                      <time
                        className="sq-visually-hidden"
                        dateTime={message.createdAt}
                      >
                        {timeFormat.format(new Date(message.createdAt))}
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
      {page && !atBottom && (
        <button
          className="friend-chat-button friend-chat-jump"
          type="button"
          onClick={() => setAtBottom(true)}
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
              maxLength={MAX_TEXT_LENGTH}
              rows={1}
              enterKeyHint="send"
              // Lecture seule plutôt que désactivé : le champ garde le focus et le clavier reste ouvert.
              readOnly={sending}
              value={draft}
              placeholder="Écrire un message…"
              onKeyDown={sendOnEnter}
              onChange={(event) => {
                setDraft(event.target.value);
                setFailed(null);
                setSendError(null);
              }}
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
