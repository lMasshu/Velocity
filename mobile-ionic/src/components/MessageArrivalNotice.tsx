import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { unreadMessagesLabel, useMessageUnread } from "../data/messageUnread";
import { useToasts } from "../hooks/useToasts";
import { cheminMessagerie } from "../services/messageNavigation";

export default function MessageArrivalNotice() {
  const { unreadCount } = useMessageUnread();
  const { showToast, dismissToast } = useToasts();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const previousCount = useRef(0);
  const noticeId = useRef<string | null>(null);

  useEffect(() => {
    const increased = unreadCount > previousCount.current;
    previousCount.current = unreadCount;
    const reading =
      pathname === "/messages" || /^\/amis\/[^/]+\/messages\/?$/.test(pathname);
    if ((reading || unreadCount === 0 || increased) && noticeId.current) {
      dismissToast(noticeId.current);
      noticeId.current = null;
    }
    if (increased && !reading) {
      noticeId.current = showToast({
        message: `Tu as ${unreadMessagesLabel(unreadCount)}.`,
        action: {
          label: "Ouvrir",
          run: () => navigate(cheminMessagerie(window.location.pathname)),
        },
      });
    }
  }, [dismissToast, navigate, pathname, showToast, unreadCount]);

  useEffect(
    () => () => {
      if (noticeId.current) dismissToast(noticeId.current);
    },
    [dismissToast],
  );

  return null;
}
