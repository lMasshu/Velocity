import { useRef, type KeyboardEvent } from "react";
import { unreadMessagesLabel } from "../../../data/messageUnread";
import type { MessageUnreadCountsDto } from "../../../services/groupChatsDto";
import { panelId, tabId } from "../../../components/profileTabIds";
import type { MessagesTab } from "./groupChatPaths";
import { formatUnreadBadge } from "./groupChatText";
import "./GroupChats.css";
import { segmentStyle } from "../../../components/segmentIndicator";

const TABS: { id: MessagesTab; label: string }[] = [
  { id: "conversations", label: "Conversations" },
  { id: "groups", label: "Groupes" },
];

export interface MessagesTabsProps {
  activeTab: MessagesTab;
  onChange: (tab: MessagesTab) => void;
  /** Non-lus de chaque onglet ; `null` tant qu'ils sont inconnus (aucune pastille). */
  unread: MessageUnreadCountsDto | null;
  /** Préfixe des identifiants DOM, qui relient chaque onglet à son panneau. */
  idPrefix: string;
}

function unreadOf(
  tab: MessagesTab,
  unread: MessageUnreadCountsDto | null,
): number {
  if (!unread) return 0;
  return tab === "groups" ? unread.groupUnreadCount : unread.unreadCount;
}

/**
 * Onglets Conversations et Groupes de l'écran Messages (motif ARIA « tabs », flèches, Début
 * et Fin). Contrairement aux onglets du profil, les deux noms restent visibles et chaque
 * onglet porte sa pastille de non-lus, lue dans son nom comme celle du bouton Messages :
 * « Groupes, 3 messages non lus ». Le nom commence par le libellé visible (WCAG 2.5.3).
 */
export default function MessagesTabs({
  activeTab,
  onChange,
  unread,
  idPrefix,
}: MessagesTabsProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: TABS.length - 1,
    };
    if (!(event.key in moves)) return;

    event.preventDefault();
    const next = (moves[event.key] + TABS.length) % TABS.length;
    onChange(TABS[next].id);
    buttons.current[next]?.focus();
  };

  return (
    <div
      className="messages-tabs"
      role="tablist"
      aria-label="Sections de la messagerie"
      style={segmentStyle(
        TABS.length,
        TABS.findIndex((tab) => tab.id === activeTab),
      )}
    >
      <span className="sq-segment-indicator" aria-hidden="true" />
      {TABS.map((tab, index) => {
        const selected = tab.id === activeTab;
        const count = unreadOf(tab.id, unread);
        return (
          <button
            key={tab.id}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="tab"
            id={tabId(idPrefix, tab.id)}
            aria-selected={selected}
            aria-controls={panelId(idPrefix, tab.id)}
            aria-label={
              count > 0
                ? `${tab.label}, ${unreadMessagesLabel(count)}`
                : undefined
            }
            tabIndex={selected ? 0 : -1}
            className="messages-tab"
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <span className="messages-tab-label">{tab.label}</span>
            {count > 0 && (
              <span className="messages-tab-badge" aria-hidden="true">
                {formatUnreadBadge(count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
