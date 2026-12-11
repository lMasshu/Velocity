import { useId, useRef, useState, type FormEvent } from "react";
import { apiClient } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_NAME_MAX_LENGTH,
  normalizeGroupChatName,
} from "../../../services/groupChatsDto";
import {
  groupChatErrorMessage,
  type GroupChatErrorTexts,
} from "./groupChatErrors";
import {
  groupChatNameCounter,
  groupChatNameCounterLabel,
  groupChatNameLength,
  groupChatNameProblem,
} from "./groupChatName";
import { isGroupChatGone } from "./useGroupChatDetails";
import "./GroupChats.css";
import "./GroupChatDetails.css";

const RENAME_ERRORS: GroupChatErrorTexts = {
  invalid: `Choisis un nom de 1 à ${formatMetricNumber(GROUP_CHAT_NAME_MAX_LENGTH)} caractères.`,
  fallback: "Impossible de renommer le groupe. Réessaie.",
};

interface Notice {
  text: string;
  error: boolean;
}

export interface GroupChatRenameFormProps {
  groupId: string;
  /** Nom actuel : le champ le reprend tant qu'il n'a pas été modifié ; `null` sans nom. */
  name: string | null;
  /** Titre affiché sans nom (les autres membres), proposé dans le champ vide. */
  placeholder: string;
  /** Nom enregistré : la page met son détail à jour. */
  onRenamed: (name: string) => void;
  /** Discussion disparue (`404`) : la page affiche son écran dédié. */
  onUnavailable: () => void;
}

/**
 * Renommage d'un groupe, ouvert à tous ses membres, avec les règles de la création. Le bouton
 * reste annoncé désactivé tant que le nom est invalide ou inchangé : l'API ne ferait rien du
 * nom actuel. Entrée enregistre.
 */
export default function GroupChatRenameForm({
  groupId,
  name,
  placeholder,
  onRenamed,
  onUnavailable,
}: GroupChatRenameFormProps) {
  const labelId = useId();
  const inputId = useId();
  const counterId = useId();
  const hintId = useId();
  const reasonId = useId();
  // null : le champ suit le nom actuel, relu avec le groupe.
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Garde contre un second envoi avant le rendu suivant (Entrée maintenue, double appui).
  const submitting = useRef(false);

  const value = draft ?? name ?? "";
  const length = groupChatNameLength(value);
  const normalized = normalizeGroupChatName(value);
  // Groupe sans nom et champ intact : rien à reprocher, le bouton attend un nom.
  const problem =
    draft === null && name === null ? null : groupChatNameProblem(value);
  const unchanged = normalized === name;
  const blocked = pending || normalized === null || unchanged;

  const change = (next: string) => {
    setDraft(next);
    setNotice(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || blocked || normalized === null) return;

    submitting.current = true;
    setPending(true);
    setNotice(null);
    try {
      await apiClient.renameGroupChat(groupId, normalized);
      setDraft(null);
      onRenamed(normalized);
      setNotice({ text: "Nom du groupe modifié.", error: false });
    } catch (error) {
      if (isGroupChatGone(error)) {
        onUnavailable();
        return;
      }
      setNotice({
        text: groupChatErrorMessage(error, RENAME_ERRORS),
        error: true,
      });
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };

  return (
    <form
      className="group-chat-rename"
      aria-labelledby={labelId}
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <div className="group-chat-label-row">
        <label id={labelId} className="group-chat-label" htmlFor={inputId}>
          Nom du groupe
        </label>
        <span
          className="group-chat-counter"
          data-over={length > GROUP_CHAT_NAME_MAX_LENGTH ? "true" : undefined}
          aria-hidden="true"
        >
          {groupChatNameCounter(length)}
        </span>
      </div>
      <input
        id={inputId}
        className="group-chat-input"
        type="text"
        autoComplete="off"
        enterKeyHint="done"
        value={value}
        placeholder={placeholder}
        aria-invalid={problem !== null && length > 0}
        aria-describedby={`${counterId} ${hintId}`}
        onChange={(event) => change(event.target.value)}
      />
      <span id={counterId} className="sq-visually-hidden">
        {groupChatNameCounterLabel(length)}
      </span>
      <p id={hintId} className="group-chat-hint">
        {name === null
          ? "Sans nom, chaque membre voit les pseudos des autres. Tous les membres peuvent le nommer."
          : "Tous les membres voient ce nom et peuvent le changer."}
      </p>

      {problem && (
        <p id={reasonId} className="group-chat-create-reason">
          {problem}
        </p>
      )}
      {notice?.error && (
        <p className="group-chat-error" role="alert">
          {notice.text}
        </p>
      )}

      <button
        type="submit"
        className="sq-button-primary group-chat-submit"
        aria-disabled={blocked}
        aria-describedby={problem ? reasonId : undefined}
      >
        {pending ? "Renommage…" : "Renommer le groupe"}
      </button>
      {/* Zone annoncée présente dès l'affichage : la confirmation est lue dès qu'elle apparaît. */}
      <div role="status">
        {notice && !notice.error && (
          <p className="group-chat-status">{notice.text}</p>
        )}
      </div>
    </form>
  );
}
