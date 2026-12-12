import {
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
  useIonRouter,
} from "@ionic/react";
import { peopleOutline } from "ionicons/icons";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useMatch } from "react-router-dom";
import ErrorBoundary from "../../../components/ErrorBoundary";
import PageBackButton from "../../../components/PageBackButton";
import FriendPicker from "./FriendPicker";
import {
  GROUP_CHAT_CREATION_ERRORS,
  groupChatErrorMessage,
  isGroupChatRefusal,
} from "./groupChatErrors";
import {
  groupChatNameCounter,
  groupChatNameCounterLabel,
  groupChatNameLength,
  groupChatNameProblem,
  groupChatTitle,
  sortUsernames,
} from "./groupChatName";
import {
  groupChatPath,
  isFromHome,
  messagesPath,
  messagesTabFromSearch,
  NEW_GROUP_CHAT_ROUTE,
  privateConversationPath,
} from "./groupChatPaths";
import { formatFriendCount } from "./groupChatText";
import { useMutualFriends } from "./useMutualFriends";
import { useValueWhileActive } from "./useValueWhileActive";
import { formatMemberCount } from "../../teams/teamFormat";
import { apiClient } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_MAX_INITIAL_FRIENDS,
  GROUP_CHAT_MIN_INITIAL_FRIENDS,
  GROUP_CHAT_NAME_MAX_LENGTH,
  normalizeGroupChatName,
} from "../../../services/groupChatsDto";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import "./GroupChats.css";
import "../Messages.css";

const GROUP_MIN_FRIENDS = GROUP_CHAT_MIN_INITIAL_FRIENDS;
const MAX_FRIENDS = GROUP_CHAT_MAX_INITIAL_FRIENDS;

/**
 * Ce qui empêche encore d'écrire, `null` quand tout est prêt : un ami au moins, et un nom
 * valable s'il est saisi pour un groupe (sans nom, chacun y voit les pseudos des autres).
 */
function blockingReason(rawName: string, chosenCount: number): string | null {
  if (chosenCount === 0) return "Choisis au moins un ami.";
  if (chosenCount < GROUP_MIN_FRIENDS) return null;
  if (groupChatNameLength(rawName) === 0) return null;
  return groupChatNameProblem(rawName);
}

/** Annoncé à chaque case cochée ou décochée : avec qui la conversation va s'ouvrir. */
function selectionSummary(chosen: readonly TeamPlayerDto[]): string {
  if (chosen.length === 0) return "Aucun ami choisi.";
  if (chosen.length === 1) return `Conversation avec ${chosen[0].username}.`;

  const friends = `${formatFriendCount(chosen.length)} choisis`;
  const members = formatMemberCount(chosen.length + 1);
  return chosen.length >= MAX_FRIENDS
    ? `${friends} : groupe de ${members} avec toi, le maximum.`
    : `${friends} : groupe de ${members} avec toi.`;
}

/** Aucun ami réciproque : personne à qui écrire, l'écran dit comment en avoir. */
function NoMutualFriends() {
  return (
    <div className="message-inbox-state">
      <span className="message-inbox-empty-icon" aria-hidden="true">
        <IonIcon icon={peopleOutline} />
      </span>
      <h1>Aucun ami réciproque</h1>
      <p>
        La messagerie réunit des amis réciproques : des joueurs que tu suis et
        qui te suivent. Suis des joueurs depuis l’onglet Amis ; dès qu’ils te
        suivent en retour, tu peux leur écrire ou créer un groupe avec eux.
      </p>
      <Link to="/amis" className="sq-button-primary group-chat-empty-action">
        Trouver des amis
      </Link>
    </div>
  );
}

/**
 * « Nouveau message », comme sur Instagram : on choisit d'abord ses amis réciproques. Un seul
 * ami ouvre la conversation privée ; à partir de deux, un nom facultatif apparaît et le bouton
 * crée le groupe. Sans nom saisi, le groupe est créé sans nom : chaque membre y voit les
 * pseudos des autres (`groupChatTitle`), aucun n'est figé dans le groupe. Le bouton reste annoncé désactivé tant qu'il manque quelque chose,
 * avec la raison écrite au-dessus. Un réessai du même contenu garde son `clientGroupId` :
 * l'API renvoie alors le groupe déjà créé au lieu d'en créer un second. La conversation
 * ouverte remplace cet écran dans l'historique.
 */
export default function GroupChatCreate() {
  const active = Boolean(useMatch(NEW_GROUP_CHAT_ROUTE));
  const { search } = useLocation();
  const fromHome = useValueWhileActive(isFromHome(search), active);
  const fromTab = useValueWhileActive(messagesTabFromSearch(search), active);
  const router = useIonRouter();
  const nameId = useId();
  const counterId = useId();
  const nameHintId = useId();
  const friendsTitleId = useId();
  const friendsHintId = useId();
  const reasonId = useId();
  const friendsSection = useRef<HTMLElement>(null);
  const { resource, reload } = useMutualFriends(active);
  const [name, setName] = useState("");
  const [selection, setSelection] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Garde contre un second envoi avant le rendu suivant (double appui).
  const submitting = useRef(false);
  // Contenu de la dernière tentative et son identifiant, gardé pour chaque réessai.
  const attempt = useRef<{ key: string; clientGroupId: string } | null>(null);
  // Un groupe créé après la sortie de l'écran ne ramène pas le joueur dessus.
  const activeRef = useRef(active);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const friends = resource.status === "ready" ? resource.data : null;
  const refreshFailed = resource.status === "ready" && resource.error !== null;
  // Dans l'ordre du choix ; un ami retiré de la liste à une relecture sort de la sélection.
  const friendsById = new Map(
    (friends ?? []).map((friend) => [friend.id, friend]),
  );
  const chosen = [...selection]
    .map((id) => friendsById.get(id))
    .filter((friend): friend is TeamPlayerDto => friend !== undefined);
  const chosenIds = new Set(chosen.map((friend) => friend.id));
  const isGroup = chosen.length >= GROUP_MIN_FRIENDS;
  // Titre que je verrai sans nom saisi, proposé dans le champ.
  const untitled = groupChatTitle(
    null,
    sortUsernames(chosen.map((friend) => friend.username)),
  );
  const length = groupChatNameLength(name);
  const nameInvalid =
    length > GROUP_CHAT_NAME_MAX_LENGTH ||
    (length > 0 && normalizeGroupChatName(name) === null);
  const reason = blockingReason(name, chosen.length);

  const changeName = (value: string) => {
    setName(value);
    setError(null);
  };

  const toggleFriend = (playerId: string, checked: boolean) => {
    setSelection((previous) => {
      const next = new Set(previous);
      if (checked) next.add(playerId);
      else next.delete(playerId);
      return next;
    });
    setError(null);
  };

  const retryFriends = () => {
    reload();
    friendsSection.current?.focus();
  };

  const reset = () => {
    attempt.current = null;
    setName("");
    setSelection(new Set());
  };

  const openPrivateConversation = (peerId: string) => {
    reset();
    router.push(
      privateConversationPath(peerId, fromHome),
      "forward",
      "replace",
    );
  };

  const createGroup = async (memberIds: readonly string[]) => {
    const groupName = length > 0 ? normalizeGroupChatName(name) : null;
    if (length > 0 && groupName === null) return;

    // Même nom et mêmes amis : même identifiant. Tout changement en tire un nouveau.
    const key = JSON.stringify([groupName, [...memberIds].sort()]);
    const previous = attempt.current;
    const clientGroupId =
      previous?.key === key ? previous.clientGroupId : crypto.randomUUID();
    attempt.current = { key, clientGroupId };

    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      const group = await apiClient.createGroupChat({
        clientGroupId,
        name: groupName,
        memberIds,
      });
      reset();
      if (activeRef.current) {
        router.push(groupChatPath(group.id, fromHome), "forward", "replace");
      }
    } catch (failure) {
      // Identifiant déjà lié à un groupe qui ne correspond plus : le suivant en crée un autre.
      if (isGroupChatRefusal(failure, "creationConflict")) {
        attempt.current = null;
      }
      // Un ami choisi n'est plus proposable : la liste relue le retire de la sélection.
      if (
        isGroupChatRefusal(failure, "playerNotFound") ||
        isGroupChatRefusal(failure, "notMutualFriend")
      ) {
        reload();
      }
      setError(groupChatErrorMessage(failure, GROUP_CHAT_CREATION_ERRORS));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };

  const submit = () => {
    if (submitting.current || reason !== null) return;
    if (chosen.length === 1) openPrivateConversation(chosen[0].id);
    else void createGroup(chosen.map((friend) => friend.id));
  };

  /**
   * Entrée dans le champ du nom crée le groupe : sur un téléphone, le clavier ouvert cache le
   * bouton du pied de page. Pendant une saisie composée (accent), Entrée valide le caractère.
   */
  const createOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  const noFriends = friends?.length === 0;
  const submitLabel = !isGroup
    ? "Discuter"
    : pending
      ? "Création…"
      : "Créer le groupe";

  return (
    <>
      <IonHeader className="messages-header">
        <IonToolbar>
          <IonButtons slot="start">
            <PageBackButton
              to={messagesPath(fromTab, fromHome)}
              accessibleLabel={
                fromTab === "groups"
                  ? "Retour aux groupes"
                  : "Retour aux conversations"
              }
            />
          </IonButtons>
          <IonTitle>Nouveau message</IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent className="messages-content">
        <ErrorBoundary fallbackTitle="Impossible d’afficher le nouveau message">
          <main className="group-chat-create">
            {noFriends ? (
              <NoMutualFriends />
            ) : (
              <section
                ref={friendsSection}
                tabIndex={-1}
                className="group-chat-section"
                aria-labelledby={friendsTitleId}
              >
                <h2 id={friendsTitleId} className="group-chat-section-title">
                  À qui écrire ?
                </h2>
                <p id={friendsHintId} className="group-chat-hint">
                  Choisis un ami réciproque pour lui écrire, ou plusieurs pour
                  créer un groupe ({formatMetricNumber(MAX_FRIENDS)} au plus).
                </p>

                {resource.status === "loading" && (
                  <div className="group-chat-picker-skeleton" aria-busy="true">
                    <span className="sq-visually-hidden" role="status">
                      Chargement de tes amis
                    </span>
                    {[0, 1, 2].map((row) => (
                      <div
                        key={row}
                        className="sq-skeleton"
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                )}

                {(resource.status === "failed" || refreshFailed) && (
                  <div className="group-chat-error">
                    <p role="alert">
                      {refreshFailed
                        ? "Impossible d’actualiser tes amis."
                        : "Impossible de charger tes amis."}
                    </p>
                    <button
                      type="button"
                      className="sq-button-secondary group-chat-retry"
                      onClick={retryFriends}
                    >
                      Réessayer
                    </button>
                  </div>
                )}

                {friends && friends.length > 0 && (
                  <FriendPicker
                    friends={friends}
                    selected={chosenIds}
                    max={MAX_FRIENDS}
                    onToggle={toggleFriend}
                    labelledBy={friendsTitleId}
                    describedBy={friendsHintId}
                  />
                )}

                {friends?.length === 1 && (
                  <div className="group-chat-note">
                    <p>
                      Suis d’autres joueurs : dès qu’ils te suivent en retour,
                      tu peux créer un groupe avec eux.
                    </p>
                    <Link
                      to="/amis"
                      className="sq-button-secondary group-chat-retry"
                    >
                      Trouver des amis
                    </Link>
                  </div>
                )}
              </section>
            )}
          </main>
        </ErrorBoundary>
      </IonContent>

      {!noFriends && (
        <IonFooter className="group-chat-create-bar">
          <div className="group-chat-create-footer">
            <p className="group-chat-create-summary" role="status">
              {selectionSummary(chosen)}
            </p>

            {/* Sous la liste, dans le pied de page : son apparition ne décale pas les amis. */}
            {isGroup && (
              <div className="group-chat-field">
                <div className="group-chat-label-row">
                  <label className="group-chat-label" htmlFor={nameId}>
                    Nom du groupe (facultatif)
                  </label>
                  <span
                    className="group-chat-counter"
                    data-over={
                      length > GROUP_CHAT_NAME_MAX_LENGTH ? "true" : undefined
                    }
                    aria-hidden="true"
                  >
                    {groupChatNameCounter(length)}
                  </span>
                </div>
                <input
                  id={nameId}
                  className="group-chat-input"
                  type="text"
                  autoComplete="off"
                  enterKeyHint="go"
                  placeholder={untitled}
                  value={name}
                  aria-invalid={nameInvalid}
                  aria-describedby={`${counterId} ${nameHintId}`}
                  onChange={(event) => changeName(event.target.value)}
                  onKeyDown={createOnEnter}
                />
                <span id={counterId} className="sq-visually-hidden">
                  {groupChatNameCounterLabel(length)}
                </span>
                <p id={nameHintId} className="group-chat-hint">
                  Sans nom, chaque membre voit les pseudos des autres. Tous
                  pourront le nommer.
                </p>
              </div>
            )}

            {error && (
              <p className="group-chat-error" role="alert">
                {error}
              </p>
            )}
            {reason && (
              <p id={reasonId} className="group-chat-create-reason">
                {reason}
              </p>
            )}
            <button
              type="button"
              className="sq-button-primary group-chat-create-submit"
              aria-disabled={pending || reason !== null}
              aria-describedby={reason ? reasonId : undefined}
              onClick={submit}
            >
              {submitLabel}
            </button>
          </div>
        </IonFooter>
      )}
    </>
  );
}
