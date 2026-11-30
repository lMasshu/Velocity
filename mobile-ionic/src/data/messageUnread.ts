import { createContext, useContext } from "react";

export const MessageUnreadContext = createContext<{
  unreadCount: number;
  refreshUnread: () => void;
}>({
  unreadCount: 0,
  refreshUnread: () => undefined,
});

export function useMessageUnread() {
  return useContext(MessageUnreadContext);
}

export function unreadMessagesLabel(count: number): string {
  return count === 1 ? "1 message non lu" : `${count} messages non lus`;
}
