import { useId, useState } from "react";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import PlayerAvatar from "../../../components/PlayerAvatar";
import { quoted } from "./groupChatText";
import "./GroupChats.css";

export interface FriendPickerProps {
  /** Amis proposés, dans l'ordre de l'API (par pseudo). */
  friends: readonly TeamPlayerDto[];
  /** Amis cochés. Un ami masqué par la recherche reste coché. */
  selected: ReadonlySet<string>;
  /** Amis cochés au plus : une fois ce nombre atteint, les autres cases se désactivent. */
  max: number;
  onToggle: (playerId: string, checked: boolean) => void;
  /** Identifiant du titre qui nomme la liste des cases. */
  labelledBy: string;
  /** Identifiant du texte qui décrit la liste (règles du choix). */
  describedBy?: string;
  /** Membres actuels du groupe : cases cochées et désactivées, notés « Déjà membre ». */
  memberIds?: ReadonlySet<string>;
}

/** Clé de recherche : sans accents ni casse, pour que « elo » trouve « Éloïse ». */
function searchKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("fr-FR");
}

const NO_MEMBER: ReadonlySet<string> = new Set();

/**
 * Choix d'amis réciproques par cases à cocher, avec une recherche locale par pseudo. Chaque
 * ligne entière (case, avatar, pseudo) est une cible tactile de 56 px.
 */
export default function FriendPicker({
  friends,
  selected,
  max,
  onToggle,
  labelledBy,
  describedBy,
  memberIds = NO_MEMBER,
}: FriendPickerProps) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const search = searchKey(query.trim());
  const visible = search
    ? friends.filter((friend) => searchKey(friend.username).includes(search))
    : friends;
  const noMatch = search !== "" && visible.length === 0;
  const full = selected.size >= max;

  return (
    <div className="group-chat-picker">
      <input
        type="search"
        className="group-chat-input"
        aria-label="Rechercher un ami"
        aria-controls={listId}
        placeholder="Rechercher un ami"
        autoComplete="off"
        enterKeyHint="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      {/* Zone annoncée présente dès l'affichage : son message est lu dès qu'il apparaît. */}
      <div role="status">
        {noMatch && (
          <p className="group-chat-picker-empty">
            Aucun ami ne correspond à {quoted(query.trim())}.
          </p>
        )}
      </div>

      <div
        role="group"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        hidden={visible.length === 0}
      >
        <ul id={listId} className="group-chat-options">
          {visible.map((friend) => {
            const isMember = memberIds.has(friend.id);
            const checked = isMember || selected.has(friend.id);
            const disabled = isMember || (!checked && full);
            return (
              <li key={friend.id}>
                <label
                  className={`group-chat-option${checked && !isMember ? " is-selected" : ""}${disabled ? " is-disabled" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={(event) =>
                      onToggle(friend.id, event.target.checked)
                    }
                  />
                  <PlayerAvatar
                    username={friend.username}
                    avatarUrl={friend.avatarUrl}
                    className="group-chat-option-avatar"
                  />
                  <span className="group-chat-option-text">
                    <span className="group-chat-option-name">
                      {friend.username}
                    </span>
                    {isMember && (
                      <span className="group-chat-option-note">
                        {" "}
                        Déjà membre
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
