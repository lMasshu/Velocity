import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { unreadMessagesLabel, useMessageUnread } from "../data/messageUnread";
import { useToasts } from "../hooks/useToasts";
import {
  cheminMessagerie,
  estLectureDeMessages,
} from "../services/messageNavigation";
import { pushMessageEvent, type PushMessage } from "../services/androidPush";

export default function MessageArrivalNotice() {
  const { unreadCount } = useMessageUnread();
  const { showToast, dismissToast } = useToasts();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const previousCount = useRef(0);
  const noticeId = useRef<string | null>(null);
  const systemNoticeUntil = useRef(0);

  useEffect(() => {
    const onMessage = (event: Event) => {
      if (!(event as CustomEvent<PushMessage>).detail.displayed) return;
      systemNoticeUntil.current = Date.now() + 5000;
      if (noticeId.current) dismissToast(noticeId.current);
      noticeId.current = null;
    };
    window.addEventListener(pushMessageEvent, onMessage);
    return () => window.removeEventListener(pushMessageEvent, onMessage);
  }, [dismissToast]);

  useEffect(() => {
    const increased = unreadCount > previousCount.current;
    previousCount.current = unreadCount;
    // Boîte de réception, conversation privée ou discussion d'un groupe : rien à signaler.
    const reading = estLectureDeMessages(pathname);
    if ((reading || unreadCount === 0 || increased) && noticeId.current) {
      dismissToast(noticeId.current);
      noticeId.current = null;
    }
    if (increased && !reading && Date.now() >= systemNoticeUntil.current) {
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
