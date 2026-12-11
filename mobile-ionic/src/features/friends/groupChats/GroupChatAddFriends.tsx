import { IonIcon } from "@ionic/react";
import { personAddOutline } from "ionicons/icons";
import { useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_MAX_ADDITIONS,
  GROUP_CHAT_MAX_MEMBERS,
  type GroupChatMemberDto,
} from "../../../services/groupChatsDto";
import { formatMemberCount } from "../../teams/teamFormat";
import FriendPicker from "./FriendPicker";
import {
  groupChatErrorMessage,
  isGroupChatRefusal,
  type GroupChatErrorTexts,
} from "./groupChatErrors";
import { formatFriendCount } from "./groupChatText";
import { useMutualFriends } from "./useMutualFriends";
import "./GroupChats.css";
import "./GroupChatDetails.css";

/** Espace insécable : un nombre et son nom ne se séparent pas en fin de ligne. */
const NBSP = "\u00a0";

const ADD_ERRORS: GroupChatErrorTexts = {
  invalid: `Choisis de 1 à ${formatMetricNumber(GROUP_CHAT_MAX_ADDITIONS)} amis.`,
  fallback: "Impossible d’ajouter ces amis. Réessaie.",
};

/**
 * Places libres d'après les membres que je vois. L'API compte aussi ceux qui me sont masqués
 * (blocage, compte sanctionné) : elle reste juge, par son refus « groupe complet ».
 */
function remainingPlaces(visibleMembers: number): number {
  return Math.max(0, GROUP_CHAT_MAX_MEMBERS - visibleMembers);
}

/** « 3 places libres », « 1 place libre », ou le groupe complet. */
function placesText(remaining: number): string {
  if (remaining === 0) {
    return `Le groupe est complet : ${formatMemberCount(GROUP_CHAT_MAX_MEMBERS)} au plus.`;
  }
  const plural = remaining > 1 ? "s" : "";
  return `${formatMetricNumber(remaining)}${NBSP}place${plural} libre${plural}`;
}

/** « 2 amis choisis. », annoncé à chaque case cochée ou décochée. */
function selectionSummary(chosenCount: number, remaining: number): string {
  if (chosenCount === 0) return "Aucun ami choisi.";

  const friends = `${formatFriendCount(chosenCount)} ${chosenCount > 1 ? "choisis" : "choisi"}`;
  return chosenCount === remaining
    ? `${friends} : le groupe sera complet.`
    : `${friends}.`;
}

/** Ce qui empêche encore l'ajout ; `null` quand il est possible. */
function blockingReason(chosenCount: number, max: number): string | null {
  if (chosenCount === 0) return "Choisis au moins un ami.";
  if (chosenCount > max) return `Choisis ${formatFriendCount(max)} au plus.`;
  return null;
}

function addedText(count: number): string {
  return `${formatFriendCount(count)} ${count > 1 ? "ajoutés" : "ajouté"} au groupe.`;
}

export interface GroupChatAddFriendsProps {
  groupId: string;
  /** Membres que je vois, moi compris : notés « Déjà membre » dans le choix. */
  members: readonly GroupChatMemberDto[];
  /** Page affichée : les amis ne sont lus que sur la page affichée, panneau ouvert. */
  active: boolean;
  /** Amis ajoutés, ou groupe complet : la page relit les membres. */
  onMembersChanged: () => void;
  /** Discussion disparue (`404` « Discussion introuvable. ») : la page affiche son écran dédié. */
  onUnavailable: () => void;
}

/**
 * « Ajouter des amis » : un bouton qui ouvre le choix parmi mes amis réciproques, les membres
 * actuels cochés et désactivés, dans la limite des places libres. Le bouton d'ajout reste
 * annoncé désactivé tant que rien n'est choisi, avec la raison écrite au-dessus. Tout ou
 * rien : un refus de l'API n'ajoute personne et garde la sélection.
 */
export default function GroupChatAddFriends({
  groupId,
  members,
  active,
  onMembersChanged,
  onUnavailable,
}: GroupChatAddFriendsProps) {
  const panelId = useId();
  const placesId = useId();
  const titleId = useId();
  const hintId = useId();
  const reasonId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Garde contre un second envoi avant le rendu suivant (double appui).
  const submitting = useRef(false);

  const remaining = remainingPlaces(members.length);
  const full = remaining === 0;
  const expanded = open && !full;
  const max = Math.min(remaining, GROUP_CHAT_MAX_ADDITIONS);
  const { resource, reload } = useMutualFriends(active && expanded);
  const memberIds = useMemo(
    () => new Set(members.map((member) => member.player.id)),
    [members],
  );

  const friends = resource.status === "ready" ? resource.data : null;
  const refreshFailed = resource.status === "ready" && resource.error !== null;
  const candidates = (friends ?? []).filter(
    (friend) => !memberIds.has(friend.id),
  );
  // Un ami retiré de la liste à une relecture, ou devenu membre entre-temps, sort du choix.
  const chosenIds = candidates
    .filter((friend) => selection.has(friend.id))
    .map((friend) => friend.id);
  const chosen = new Set(chosenIds);
  const reason = blockingReason(chosenIds.length, max);

  const close = () => {
    setOpen(false);
    setSelection(new Set());
    setError(null);
  };

  const switchPanel = () => {
    if (full) return;
    setNotice(null);
    if (open) {
      close();
      return;
    }
    setError(null);
    setOpen(true);
  };

  const cancel = () => {
    close();
    toggle.current?.focus();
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

  const submit = async () => {
    if (submitting.current || reason !== null) return;

    const playerIds = chosenIds;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      await apiClient.addGroupChatMembers(groupId, playerIds);
      close();
      setNotice(addedText(playerIds.length));
      onMembersChanged();
      toggle.current?.focus();
    } catch (failure) {
      if (isGroupChatRefusal(failure, "groupNotFound")) {
        onUnavailable();
        return;
      }
      // Un ami choisi n'est plus proposable : la liste relue le retire du choix.
      if (
        isGroupChatRefusal(failure, "playerNotFound") ||
        isGroupChatRefusal(failure, "notMutualFriend")
      ) {
        reload();
      }
      // Des membres sont arrivés entre-temps, ou me sont masqués : les places se relisent.
      if (isGroupChatRefusal(failure, "groupFull")) onMembersChanged();
      setError(groupChatErrorMessage(failure, ADD_ERRORS));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };

  return (
    <div className="group-chat-add">
      <button
        ref={toggle}
        type="button"
        className="group-chat-add-toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        aria-disabled={full}
        aria-describedby={placesId}
        onClick={switchPanel}
      >
        <IonIcon icon={personAddOutline} aria-hidden="true" />
        Ajouter des amis
      </button>
      <p id={placesId} className="group-chat-hint">
        {placesText(remaining)}
      </p>

      {expanded && (
        <div id={panelId} className="group-chat-add-panel">
          <h3 id={titleId} className="group-chat-section-title">
            Amis à ajouter
          </h3>
          <p id={hintId} className="group-chat-hint">
            Des amis réciproques, des joueurs que tu suis et qui te suivent.
            Chacun lira la discussion à partir de son arrivée.
          </p>

          {resource.status === "loading" && (
            <div className="group-chat-picker-skeleton" aria-busy="true">
              <span className="sq-visually-hidden" role="status">
                Chargement de tes amis
              </span>
              {[0, 1, 2].map((row) => (
                <div key={row} className="sq-skeleton" aria-hidden="true" />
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
                onClick={reload}
              >
                Réessayer
              </button>
            </div>
          )}

          {friends && candidates.length === 0 && (
            <div className="group-chat-note">
              <p>
                {friends.length === 0
                  ? "Aucun ami réciproque pour le moment. Suis des joueurs : dès qu’ils te suivent en retour, tu peux les ajouter."
                  : "Tous tes amis réciproques font déjà partie du groupe."}
              </p>
              <Link to="/amis" className="sq-button-secondary group-chat-retry">
                Trouver des amis
              </Link>
            </div>
          )}

          {friends && candidates.length > 0 && (
            <>
              <FriendPicker
                friends={friends}
                selected={chosen}
                max={max}
                onToggle={toggleFriend}
                labelledBy={titleId}
                describedBy={hintId}
                memberIds={memberIds}
              />
              <p className="group-chat-create-summary" role="status">
                {selectionSummary(chosenIds.length, remaining)}
              </p>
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
            </>
          )}

          <div className="group-chat-add-actions">
            {friends && candidates.length > 0 && (
              <button
                type="button"
                className="sq-button-primary group-chat-submit"
                aria-disabled={pending || reason !== null}
                aria-describedby={reason ? reasonId : undefined}
                onClick={() => void submit()}
              >
                {pending ? "Ajout…" : "Ajouter au groupe"}
              </button>
            )}
            <button
              type="button"
              className="sq-button-secondary group-chat-secondary"
              onClick={cancel}
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* Zone annoncée présente dès l'affichage : la confirmation est lue dès qu'elle apparaît. */}
      <div role="status">
        {notice && <p className="group-chat-status">{notice}</p>}
      </div>
    </div>
  );
}
