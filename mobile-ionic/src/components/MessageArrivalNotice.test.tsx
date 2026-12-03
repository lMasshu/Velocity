import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { MessageUnreadContext } from "../data/messageUnread";
import { ToastContext } from "../hooks/useToasts";
import MessageArrivalNotice from "./MessageArrivalNotice";

describe("notification de réception", () => {
  it("apparaît à l’arrivée et une seule fois pour un compteur inchangé", () => {
    const showToast = vi.fn(() => "notice");
    const dismissToast = vi.fn();
    const refreshUnread = vi.fn();
    const tree = (count: number) => (
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/accueil"]}
      >
        <ToastContext.Provider value={{ showToast, dismissToast }}>
          <MessageUnreadContext.Provider
            value={{ unreadCount: count, refreshUnread }}
          >
            <MessageArrivalNotice />
          </MessageUnreadContext.Provider>
        </ToastContext.Provider>
      </MemoryRouter>
    );
    const { rerender } = render(tree(1));
    expect(showToast).toHaveBeenCalledWith({
      message: "Tu as 1 message non lu.",
      action: { label: "Ouvrir", run: expect.any(Function) },
    });
    rerender(tree(1));
    expect(showToast).toHaveBeenCalledTimes(1);
    rerender(tree(2));
    expect(dismissToast).toHaveBeenCalledWith("notice");
    expect(showToast).toHaveBeenCalledTimes(2);
    rerender(tree(0));
    expect(dismissToast).toHaveBeenCalledTimes(2);
  });
});
