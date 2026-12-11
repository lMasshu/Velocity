import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useMessageUnread } from "../../../data/messageUnread";
import {
  pushMessageEvent,
  type PushMessage,
} from "../../../services/androidPush";

/** Relevé de la page la plus récente tant que l’écran est visible. */
const REFRESH_MS = 5000;
/** Distance au bas de l’historique (px) sous laquelle le lecteur est considéré en bas. */
const BOTTOM_THRESHOLD_PX = 48;
const UNCONFIRMED = "Message non confirmé. Réessaie l’envoi.";

/** Page d’une conversation : messages du plus ancien au plus récent, dans l’ordre de l’API. */
export interface ConversationPage<M> {
  messages: M[];
  /** Repère de la page précédente (identifiant d’un message), null au début de l’historique. */
  nextCursor: string | null;
}

/** Message à envoyer : le même couple repart à chaque réessai, pour que le serveur le dédoublonne. */
export interface ConversationSubmission {
  clientMessageId: string;
  text: string;
}

/** Requête qui a reçu l’erreur : lecture d’une page, envoi ou repère de lecture. */
export type ConversationOperation = "load" | "send" | "read";

/**
 * Accès d’une conversation à l’API : privée ou de groupe.
 * Créer la source avec `useMemo` sur l’identifiant de la conversation : une nouvelle
 * source relance la lecture. Une autre conversation se monte avec sa propre `key`.
 */
export interface ConversationSource<M extends { id: string }> {
  /** Page la plus récente sans `before`, sinon celle qui précède ce message. */
  load(
    before: string | undefined,
    signal: AbortSignal,
  ): Promise<ConversationPage<M>>;
  /** Envoie le couple ; la réponse est ignorée, la page récente est relue ensuite. */
  send(
    submission: ConversationSubmission,
    signal: AbortSignal,
  ): Promise<unknown>;
  /** Avance le repère de lecture jusqu’à ce message. */
  markRead(through: string, signal: AbortSignal): Promise<unknown>;
  /**
   * Refus durable qui ferme la conversation (historique et saisie masqués) : texte à
   * afficher, ou null pour une erreur passagère, à réessayer, ou à ignorer pour le repère.
   */
  refusal(error: unknown, operation: ConversationOperation): string | null;
  /**
   * Refus durable d’un seul message, conversation ouverte : texte à afficher, ou null.
   * Le couple est abandonné et le prochain envoi en tire un nouveau. Sans cette fonction,
   * tout échec d’envoi qui ne ferme pas la conversation se réessaie avec le même couple.
   */
  rejection?(error: unknown): string | null;
  /**
   * Conversation privée : une notification push de ce joueur relance la lecture.
   * Absent pour un groupe, qui n’écoute pas les notifications push.
   */
  pushPeerId?: string;
}

/** État d’une conversation ouverte, à afficher avec `ConversationThread`. */
export interface ConversationThreadState<M> {
  /** Messages chargés ; null avant la première réponse et après un refus durable. */
  page: ConversationPage<M> | null;
  /** Échec de lecture ou refus durable à afficher. */
  readError: string | null;
  /** Refus durable : l’historique et le champ de saisie disparaissent. */
  denied: boolean;
  /** Chargement de la page précédente en cours. */
  paging: boolean;
  /** Relit la page la plus récente, ou celle qui précède `before` ; sans effet pendant une autre lecture. */
  load: (before?: string) => Promise<void>;
  /** Zone défilante de l’historique. */
  scrollRef: RefObject<HTMLDivElement | null>;
  /** À appeler au défilement : le lecteur est-il en bas ? */
  trackScroll: () => void;
  /** Lecteur en bas : les nouveaux messages le gardent en bas et sont marqués lus. */
  atBottom: boolean;
  jumpToLatest: () => void;
  draft: string;
  /** Change le brouillon et oublie l’échec précédent. */
  changeDraft: (value: string) => void;
  sending: boolean;
  /** Le dernier envoi a échoué : le prochain repart avec le même couple. */
  failed: boolean;
  sendError: string | null;
  /** Envoie le brouillon ; sans effet s’il est vide ou pendant un autre envoi. */
  send: () => Promise<void>;
}

/** Ajoute la page la plus récente à l’historique chargé, sans perdre les pages précédentes. */
export function mergeLatest<M extends { id: string }>(
  previous: ConversationPage<M> | null,
  latest: ConversationPage<M>,
): ConversationPage<M> {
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

/**
 * Conversation ouverte : relevé toutes les 5 secondes (et à chaque notification push du
 * joueur), pages précédentes, repère de lecture tant que le lecteur est en bas, envoi
 * dédoublonné par son couple, et position de défilement.
 */
export function useConversationThread<M extends { id: string }>(
  source: ConversationSource<M>,
): ConversationThreadState<M> {
  const { refreshUnread } = useMessageUnread();
  const [page, setPage] = useState<ConversationPage<M> | null>(null);
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState<ConversationSubmission | null>(null);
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
  const scrollRef = useRef<HTMLDivElement>(null);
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
        const incoming = await source.load(before, controller.signal);
        if (controller.signal.aborted) return;
        if (before && scrollRef.current) {
          previousScroll.current = {
            height: scrollRef.current.scrollHeight,
            top: scrollRef.current.scrollTop,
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
        const refusal = source.refusal(error, "load");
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
    [deny, source],
  );

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void load();
    };
    const pushRefresh = (event: Event) => {
      if (
        document.hidden ||
        !source.pushPeerId ||
        (event as CustomEvent<PushMessage>).detail.peerId !== source.pushPeerId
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
  }, [load, source]);

  const latestId = page?.messages.at(-1)?.id;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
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
    const scroller = scrollRef.current;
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
    void source
      .markRead(latestId, controller.signal)
      .then(() => {
        if (controller.signal.aborted) return;
        lastRead.current = latestId;
        refreshUnread();
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // Ici, un 404 peut ne viser que le message : le prochain chargement dira si la
        // conversation a disparu. La source décide de ce qui ferme la conversation.
        const refusal = source.refusal(error, "read");
        if (refusal) deny(refusal);
      })
      .finally(() => {
        if (readMarker.current === controller) readMarker.current = null;
      });
  }, [atBottom, deny, latestId, page, refreshUnread, source]);

  const trackScroll = useCallback((): void => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    setAtBottom(
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <=
        BOTTOM_THRESHOLD_PX,
    );
  }, []);

  const jumpToLatest = useCallback(() => setAtBottom(true), []);

  const changeDraft = useCallback((value: string) => {
    setDraft(value);
    setFailed(null);
    setSendError(null);
  }, []);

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
      await source.send(submission, controller.signal);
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
      const refusal = source.refusal(error, "send");
      if (refusal) {
        setFailed(submission);
        readRequest.current?.abort();
        readRequest.current = null;
        setPaging(false);
        deny(refusal);
        return;
      }
      const rejection = source.rejection?.(error) ?? null;
      // Message refusé pour lui-même : le brouillon reste, le prochain envoi tire un nouveau couple.
      setFailed(rejection ? null : submission);
      setSendError(rejection ?? UNCONFIRMED);
    } finally {
      if (sendRequest.current === controller) {
        sendRequest.current = null;
        setSending(false);
      }
    }
  }

  return {
    page,
    readError,
    denied,
    paging,
    load,
    scrollRef,
    trackScroll,
    atBottom,
    jumpToLatest,
    draft,
    changeDraft,
    sending,
    failed: failed !== null,
    sendError,
    send,
  };
}
