import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { AuthContext } from "../../../auth/authContext";
import { useMessageEvents, useMessageFeed } from "../../../data/messageEvents";
import { useMessageUnread } from "../../../data/messageUnread";
import {
  pushMessageEvent,
  type PushMessage,
} from "../../../services/androidPush";
import type { MessageSignal } from "../../../services/messageSignals";
import { messageRefusalOf, messageRefusalText } from "./messageActions";

/**
 * Relevé de secours de la page la plus récente tant que l’écran est visible : rapide quand le
 * flux temps réel est coupé, espacé quand il est ouvert.
 */
const REFRESH_MS = 5000;
const CONNECTED_REFRESH_MS = 30_000;
/** « En train d’écrire » : au plus un signal envoyé par intervalle. */
export const TYPING_SIGNAL_INTERVAL_MS = 3000;
/** « En train d’écrire » reçu : affiché jusqu’à ce délai après le dernier signal du joueur. */
export const TYPING_VISIBLE_MS = 6000;
/** Distance au bas de l’historique (px) sous laquelle le lecteur est considéré en bas. */
const BOTTOM_THRESHOLD_PX = 48;
const UNCONFIRMED = "Message non confirmé. Réessaie l’envoi.";
const EDIT_FAILED = "Modification non enregistrée. Réessaie.";
const DELETE_FAILED = "Impossible de supprimer le message. Réessaie.";
/**
 * Un envoi en échec garde son couple et sa citation jusqu’au réessai : en changer ferait partir
 * le même texte sous un nouveau couple, en double si le premier envoi avait abouti.
 */
const RETRY_PENDING =
  "Réessaie d’abord l’envoi en échec, ou modifie son texte.";

/** Page d’une conversation : messages du plus ancien au plus récent, dans l’ordre de l’API. */
export interface ConversationPage<M> {
  messages: M[];
  /** Repère de la page précédente (identifiant d’un message), null au début de l’historique. */
  nextCursor: string | null;
}

/**
 * Message à envoyer : le même couple (avec sa cible de réponse) repart à chaque réessai, pour
 * que le serveur le dédoublonne.
 */
export interface ConversationSubmission {
  clientMessageId: string;
  text: string;
  /** Message auquel celui-ci répond ; absent hors réponse. */
  replyToId?: string;
}

/**
 * Requête qui a reçu l’erreur : lecture d’une page, envoi, repère de lecture, modification
 * ou suppression d’un message.
 */
export type ConversationOperation =
  "load" | "send" | "read" | "edit" | "delete";

/** Message auquel le prochain envoi répond, présenté au-dessus du champ. */
export interface ConversationReplyTarget {
  id: string;
  /** « Toi » ou le pseudo de l’auteur du message cité. */
  authorName: string;
  /** Texte du message cité. */
  text: string;
}

/** Message en cours de modification : son texte d’origine préremplit le champ. */
export interface ConversationEditTarget {
  id: string;
  text: string;
}

/** Saisie mise de côté pendant une modification, rendue à sa fin. */
interface SavedCompose {
  draft: string;
  reply: ConversationReplyTarget | null;
  failed: ConversationSubmission | null;
}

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
  /** Modifie un de mes messages et renvoie le message enregistré. */
  edit(messageId: string, text: string, signal: AbortSignal): Promise<M>;
  /** Supprime un de mes messages pour tout le monde. */
  remove(messageId: string, signal: AbortSignal): Promise<unknown>;
  /**
   * Refus durable qui ferme la conversation (historique et saisie masqués) : texte à
   * afficher, ou null pour une erreur passagère, à réessayer, ou à ignorer pour le repère.
   * Les refus propres à un message (`MESSAGE_NOT_FOUND`, `EDIT_WINDOW_CLOSED`,
   * `MESSAGE_DELETED`, `REPLY_UNAVAILABLE`) sont traités avant, sans passer par elle.
   */
  refusal(error: unknown, operation: ConversationOperation): string | null;
  /**
   * Refus durable d’un seul message envoyé ou modifié, conversation ouverte : texte à
   * afficher, ou null. À l’envoi, le couple est abandonné et le prochain envoi en tire un
   * nouveau. Sans cette fonction, tout échec d’envoi qui ne ferme pas la conversation se
   * réessaie avec le même couple.
   */
  rejection?(error: unknown, operation: "send" | "edit"): string | null;
  /**
   * Conversation privée : une notification push de ce joueur relance la lecture.
   * Absent pour un groupe, qui n’écoute pas les notifications push.
   */
  pushPeerId?: string;
  /** Signal du flux temps réel qui vise cette conversation : la page récente est relue. */
  matches(signal: MessageSignal): boolean;
  /** Joueur qui écrit dans cette conversation d’après ce signal, sinon null. */
  typist(signal: MessageSignal): string | null;
  /** Auteur du message, null pour un événement : son arrivée retire son « écrit… ». */
  senderOf(message: M): string | null;
  /** Signale aux autres que j’écris ; la réponse et les erreurs sont ignorées. */
  sendTyping(signal: AbortSignal): Promise<unknown>;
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
  /** Envoi ou modification en cours. */
  sending: boolean;
  /** Le dernier envoi a échoué : le prochain repart avec le même couple. */
  failed: boolean;
  /** Échec du dernier envoi, de la dernière modification ou suppression. */
  sendError: string | null;
  /**
   * Envoie le brouillon, en réponse à `reply` s’il y en a une, ou enregistre la modification
   * en cours ; sans effet s’il est vide ou pendant un autre envoi.
   */
  send: () => Promise<void>;
  /** Message auquel le prochain envoi répond. */
  reply: ConversationReplyTarget | null;
  /** Répond à ce message (quitte une modification en cours). */
  startReply: (target: ConversationReplyTarget) => void;
  cancelReply: () => void;
  /** Message en cours de modification. */
  editing: ConversationEditTarget | null;
  /** Préremplit le champ avec ce message ; le brouillon en cours est rendu à la fin. */
  startEdit: (target: ConversationEditTarget) => void;
  /** Quitte la modification et rend le brouillon d’avant. */
  cancelEdit: () => void;
  /**
   * Supprime ce message pour tout le monde : il disparaît aussitôt, sans trace, y compris
   * d’une page plus ancienne que le relevé ne relit pas. Vrai si la suppression a abouti.
   */
  remove: (messageId: string) => Promise<boolean>;
  /** Joueurs en train d’écrire, dans l’ordre où ils ont commencé. */
  typing: readonly string[];
}

/** Mêmes identifiants dans le même ordre. */
function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

/**
 * Brouillon après un envoi réussi : le champ reste modifiable pendant l’envoi (en lecture
 * seule, Chrome pour Android refermerait le clavier), donc ce qui a été tapé après le texte
 * envoyé reste pour le message suivant. Un texte réécrit pendant l’envoi reste tel quel.
 */
export function draftAfterSend(current: string, sent: string): string {
  if (current === sent) return "";
  return current.startsWith(sent)
    ? current.slice(sent.length).trimStart()
    : current;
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
 * Conversation ouverte : relecture à chaque signal du flux temps réel qui la vise et à chaque
 * (re)connexion du flux, relevé de secours (5 s flux coupé, 30 s flux ouvert) et à chaque
 * notification push du joueur, « en train d’écrire » dans les deux sens, pages précédentes, repère de lecture tant que le lecteur est en bas, envoi
 * dédoublonné par son couple, et position de défilement.
 */
export function useConversationThread<M extends { id: string }>(
  source: ConversationSource<M>,
): ConversationThreadState<M> {
  const { refreshUnread } = useMessageUnread();
  const { connected } = useMessageEvents();
  // « En train d’écrire » suit le « Vu », réciproque : coupé chez moi, le serveur ne le
  // transmettrait jamais. Lu sans exiger de session, pour les écrans de test.
  const readReceipts = useContext(AuthContext)?.player?.readReceipts !== false;
  const [page, setPage] = useState<ConversationPage<M> | null>(null);
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState<ConversationSubmission | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [sending, setSending] = useState(false);
  const [paging, setPaging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [reply, setReply] = useState<ConversationReplyTarget | null>(null);
  const [editing, setEditing] = useState<ConversationEditTarget | null>(null);
  /** Copie d’`editing`, lue après une requête : le rendu qui l’a lancée peut être dépassé. */
  const editingRef = useRef<ConversationEditTarget | null>(null);
  const savedCompose = useRef<SavedCompose | null>(null);
  const removeRequest = useRef<AbortController | null>(null);
  const readRequest = useRef<AbortController | null>(null);
  const pushRefreshPending = useRef(false);
  const sendRequest = useRef<AbortController | null>(null);
  /** Le brouillon a changé pendant l’envoi en cours : un échec ne le relance pas tel quel. */
  const draftChangedWhileSending = useRef(false);
  const readMarker = useRef<AbortController | null>(null);
  const lastRead = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousScroll = useRef<{ height: number; top: number } | null>(null);
  /** Copie de `atBottom` pour l'observateur de taille, créé une seule fois. */
  const atBottomRef = useRef(true);
  const [typing, setTyping] = useState<readonly string[]>([]);
  /** Fin d’affichage de chaque joueur qui écrit, dans l’ordre où ils ont commencé. */
  const typingUntil = useRef(new Map<string, number>());
  const typingTimer = useRef<number | undefined>(undefined);
  const lastTypingSent = useRef(0);
  const typingRequest = useRef<AbortController | null>(null);
  /** Dernier message de la page précédente ; undefined avant la première page. */
  const lastSeenId = useRef<string | null | undefined>(undefined);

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

  /** Relit la page récente, ou juste après la lecture en cours qui pourrait être dépassée. */
  const refreshLatest = useCallback((): void => {
    if (document.hidden) return;
    if (readRequest.current) pushRefreshPending.current = true;
    else void load();
  }, [load]);

  /** Retire les joueurs dont l’affichage a expiré et prévoit la prochaine expiration. */
  const publishTyping = useCallback((): void => {
    const now = Date.now();
    const until = typingUntil.current;
    for (const [playerId, end] of until) {
      if (end <= now) until.delete(playerId);
    }
    const ids = [...until.keys()];
    // Même liste : aucun rendu, un signal répété ne fait que repousser l’expiration.
    setTyping((current) => (sameIds(current, ids) ? current : ids));
    window.clearTimeout(typingTimer.current);
    typingTimer.current =
      ids.length > 0
        ? window.setTimeout(publishTyping, Math.min(...until.values()) - now)
        : undefined;
  }, []);

  useMessageFeed((event) => {
    if (event.type === "connected") {
      refreshLatest();
      return;
    }
    const typist = source.typist(event);
    if (typist !== null) {
      const known = typingUntil.current.has(typist);
      typingUntil.current.set(typist, Date.now() + TYPING_VISIBLE_MS);
      if (!known) publishTyping();
      return;
    }
    if (source.matches(event)) refreshLatest();
  });

  useEffect(
    () => () => {
      window.clearTimeout(typingTimer.current);
      typingRequest.current?.abort();
      typingRequest.current = null;
    },
    [],
  );

  // Relevé de secours, séparé pour qu’un changement d’état du flux n’abandonne aucun envoi.
  useEffect(() => {
    const timer = window.setInterval(
      refreshLatest,
      connected ? CONNECTED_REFRESH_MS : REFRESH_MS,
    );
    return () => window.clearInterval(timer);
  }, [connected, refreshLatest]);

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void load();
    };
    const pushRefresh = (event: Event) => {
      if (
        !source.pushPeerId ||
        (event as CustomEvent<PushMessage>).detail.peerId !== source.pushPeerId
      )
        return;
      refreshLatest();
    };
    void load();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener(pushMessageEvent, pushRefresh);
    return () => {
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
      removeRequest.current?.abort();
      removeRequest.current = null;
    };
  }, [load, refreshLatest, source]);

  // Un nouveau message d’un joueur qui écrivait remplace son « écrit… ».
  useEffect(() => {
    const messages = page?.messages;
    if (!messages) return;
    const previous = lastSeenId.current;
    lastSeenId.current = messages.at(-1)?.id ?? null;
    if (previous === undefined || typingUntil.current.size === 0) return;
    const start =
      previous === null
        ? 0
        : messages.findIndex((message) => message.id === previous) + 1;
    let changed = false;
    for (const message of messages.slice(start)) {
      const sender = source.senderOf(message);
      if (sender !== null && typingUntil.current.delete(sender)) changed = true;
    }
    if (changed) publishTyping();
  }, [page, publishTyping, source]);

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
    // La bulle « écrit… » s’ajoute sous le dernier message : elle reste visible en bas.
  }, [page, atBottom, typing]);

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

  /**
   * Signale que j’écris : au plus une fois par intervalle, jamais pendant une modification ni
   * un envoi, ni quand mon « Vu » est coupé.
   */
  const announceTyping = useCallback(
    (value: string): void => {
      if (
        !readReceipts ||
        !value.trim() ||
        editingRef.current ||
        sendRequest.current ||
        document.hidden
      )
        return;
      const now = Date.now();
      if (now - lastTypingSent.current < TYPING_SIGNAL_INTERVAL_MS) return;
      lastTypingSent.current = now;
      const controller = new AbortController();
      typingRequest.current = controller;
      source.sendTyping(controller.signal).then(
        () => undefined,
        // Limite de débit, réseau ou conversation fermée : la lecture suivante le dira.
        () => undefined,
      );
    },
    [readReceipts, source],
  );

  const changeDraft = useCallback(
    (value: string) => {
      if (sendRequest.current) draftChangedWhileSending.current = true;
      setDraft(value);
      setFailed(null);
      setSendError(null);
      announceTyping(value);
    },
    [announceTyping],
  );

  /** Abandonne la lecture en cours et relit la page la plus récente. */
  const reloadLatest = useCallback((): void => {
    readRequest.current?.abort();
    readRequest.current = null;
    setPaging(false);
    void load();
  }, [load]);

  /** Remplace un message chargé, où qu’il soit dans l’historique. */
  const replaceMessage = useCallback(
    (id: string, update: (message: M) => M) => {
      setPage((current) =>
        current
          ? {
              ...current,
              messages: current.messages.map((message) =>
                message.id === id ? update(message) : message,
              ),
            }
          : current,
      );
    },
    [],
  );

  const updateEditing = useCallback((target: ConversationEditTarget | null) => {
    editingRef.current = target;
    setEditing(target);
  }, []);

  /** Quitte la modification et rend la saisie mise de côté (brouillon, réponse, échec). */
  const finishEdit = useCallback((): void => {
    const saved = savedCompose.current;
    savedCompose.current = null;
    updateEditing(null);
    setDraft(saved?.draft ?? "");
    setReply(saved?.reply ?? null);
    setFailed(saved?.failed ?? null);
  }, [updateEditing]);

  const cancelEdit = useCallback((): void => {
    if (!editingRef.current || sendRequest.current) return;
    finishEdit();
    setSendError(null);
  }, [finishEdit]);

  const startEdit = useCallback(
    (target: ConversationEditTarget): void => {
      if (sendRequest.current) return;
      // Une modification qui en remplace une autre garde la saisie mise de côté par la première.
      if (!editingRef.current) {
        savedCompose.current = { draft, reply, failed };
      }
      updateEditing(target);
      setDraft(target.text);
      setReply(null);
      setFailed(null);
      setSendError(null);
    },
    [draft, failed, reply, updateEditing],
  );

  const startReply = useCallback(
    (target: ConversationReplyTarget): void => {
      if (sendRequest.current) return;
      // Une modification en cours a mis de côté l’éventuel envoi en échec : il revient avec elle.
      const pending = editingRef.current
        ? (savedCompose.current?.failed ?? null)
        : failed;
      if (editingRef.current) finishEdit();
      if (pending) {
        setSendError(RETRY_PENDING);
        return;
      }
      setReply(target);
      setSendError(null);
    },
    [failed, finishEdit],
  );

  const cancelReply = useCallback((): void => {
    if (sendRequest.current) return;
    if (failed) {
      setSendError(RETRY_PENDING);
      return;
    }
    setReply(null);
    setSendError(null);
  }, [failed]);

  async function saveEdit(
    target: ConversationEditTarget,
    text: string,
  ): Promise<void> {
    // Texte inchangé : rien à enregistrer, la mention « Modifié » n’apparaît pas.
    if (text === target.text.trim()) {
      finishEdit();
      setSendError(null);
      return;
    }

    const controller = new AbortController();
    sendRequest.current = controller;
    setSending(true);
    setSendError(null);
    try {
      const saved = await source.edit(target.id, text, controller.signal);
      if (controller.signal.aborted) return;
      replaceMessage(target.id, () => saved);
      finishEdit();
      reloadLatest();
    } catch (error) {
      if (controller.signal.aborted) return;
      const refused = messageRefusalOf(error);
      if (refused) {
        // Délai passé, message supprimé ou disparu : la modification ne peut plus aboutir.
        finishEdit();
        setSendError(messageRefusalText(refused));
        reloadLatest();
        return;
      }
      const refusal = source.refusal(error, "edit");
      if (refusal) {
        deny(refusal);
        return;
      }
      setSendError(source.rejection?.(error, "edit") ?? EDIT_FAILED);
    } finally {
      if (sendRequest.current === controller) {
        sendRequest.current = null;
        setSending(false);
      }
    }
  }

  async function send(): Promise<void> {
    const text = draft.trim();
    // `sending` couvre l'instant entre la réponse et l'affichage du champ vidé : ce rendu voit
    // encore l'ancien texte alors que `sendRequest` est déjà libéré.
    if (!text || denied || sending || sendRequest.current) return;
    if (editing) {
      await saveEdit(editing, text);
      return;
    }

    const submission = failed ?? {
      clientMessageId: crypto.randomUUID(),
      text,
      ...(reply ? { replyToId: reply.id } : {}),
    };
    const sentDraft = draft;
    const controller = new AbortController();
    sendRequest.current = controller;
    draftChangedWhileSending.current = false;
    setSending(true);
    setSendError(null);
    try {
      await source.send(submission, controller.signal);
      if (controller.signal.aborted) return;
      setDraft((current) => draftAfterSend(current, sentDraft));
      setFailed(null);
      setReply(null);
      setAtBottom(true);
      reloadLatest();
    } catch (error) {
      if (controller.signal.aborted) return;
      const refused = messageRefusalOf(error);
      if (refused) {
        // La cible de la réponse a disparu : la citation s'en va, le brouillon reste, et le
        // prochain envoi part sans réponse, avec un nouveau couple.
        if (refused === "REPLY_UNAVAILABLE") setReply(null);
        setFailed(null);
        setSendError(messageRefusalText(refused));
        reloadLatest();
        return;
      }
      const refusal = source.refusal(error, "send");
      if (refusal) {
        setFailed(submission);
        readRequest.current?.abort();
        readRequest.current = null;
        setPaging(false);
        deny(refusal);
        return;
      }
      const rejection = source.rejection?.(error, "send") ?? null;
      // Message refusé pour lui-même, ou brouillon modifié pendant l’envoi : le prochain envoi
      // part avec le texte affiché et un nouveau couple, jamais en relance de l’ancien.
      setFailed(
        rejection || draftChangedWhileSending.current ? null : submission,
      );
      setSendError(rejection ?? UNCONFIRMED);
    } finally {
      if (sendRequest.current === controller) {
        sendRequest.current = null;
        setSending(false);
      }
    }
  }

  async function remove(messageId: string): Promise<boolean> {
    if (denied || removeRequest.current) return false;

    const controller = new AbortController();
    removeRequest.current = controller;
    setSendError(null);
    try {
      await source.remove(messageId, controller.signal);
      if (controller.signal.aborted) return false;
      // Comme sur Instagram, le message disparaît sans laisser de bulle à sa place.
      setPage((current) =>
        current
          ? {
              ...current,
              messages: current.messages.filter(
                (message) => message.id !== messageId,
              ),
            }
          : current,
      );
      setReply((current) => (current?.id === messageId ? null : current));
      if (editingRef.current?.id === messageId && !sendRequest.current) {
        finishEdit();
      }
      reloadLatest();
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const refused = messageRefusalOf(error);
      if (refused) {
        setSendError(messageRefusalText(refused));
        reloadLatest();
        return false;
      }
      const refusal = source.refusal(error, "delete");
      if (refusal) deny(refusal);
      else setSendError(DELETE_FAILED);
      return false;
    } finally {
      if (removeRequest.current === controller) removeRequest.current = null;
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
    reply,
    startReply,
    cancelReply,
    editing,
    startEdit,
    cancelEdit,
    remove,
    typing,
  };
}
