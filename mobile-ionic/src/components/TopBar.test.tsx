import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import TopBar from "./TopBar";
import MessageUnreadProvider from "../data/MessageUnreadProvider";
import { apiClient } from "../services/apiClient";
import {
  createNotificationReadState,
  NotificationReadContext,
} from "../data/notificationReadState";

describe("TopBar Component", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/accueil");
    document.documentElement.removeAttribute("data-theme");
  });

  it("renders app title and navigation buttons", async () => {
    render(
      <IonReactRouter>
        <TopBar title="Test Title" />
      </IonReactRouter>,
    );

    expect(screen.getByText("Test Title")).toBeInTheDocument();
    expect(screen.getByLabelText("Messages")).toBeInTheDocument();
    expect(screen.getByLabelText(/Notifications/i)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Paramètres"));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/parametres");
    });
  });

  it("affiche le badge de messages à l’ouverture et mène à la boîte de réception", async () => {
    const count = vi
      .spyOn(apiClient, "getUnreadMessageCount")
      .mockResolvedValue(2);
    try {
      render(
        <MessageUnreadProvider>
          <IonReactRouter>
            <TopBar />
          </IonReactRouter>
        </MessageUnreadProvider>,
      );
      const shortcut = await screen.findByLabelText(
        "Messages, 2 messages non lus",
      );
      expect(shortcut).toHaveTextContent("2");
      fireEvent.click(shortcut);
      await waitFor(() => expect(window.location.pathname).toBe("/messages"));
    } finally {
      count.mockRestore();
    }
  });

  it("renders theme toggle button and toggles theme on click", () => {
    render(
      <IonReactRouter>
        <TopBar />
      </IonReactRouter>,
    );

    const themeButton = screen.getByLabelText(/Activer le mode/i);
    expect(themeButton).toBeInTheDocument();

    fireEvent.click(themeButton);
    expect(localStorage.getItem("stride_theme_preference")).toBeTruthy();
  });

  it("affiche le nombre de notifications non lues renvoyé par le serveur", async () => {
    const store = createNotificationReadState({
      getNotifications: vi.fn(async () => ({
        notifications: [],
        unreadCount: 1,
      })),
      setNotificationsRead: vi.fn(async () => 0),
      followPlayer: vi.fn(async () => undefined),
    });
    render(
      <NotificationReadContext.Provider value={store}>
        <IonReactRouter>
          <TopBar />
        </IonReactRouter>
      </NotificationReadContext.Provider>,
    );
    const bell = screen.getByLabelText(/Notifications/i);
    expect(bell).not.toHaveTextContent("1");

    await store.refresh();

    await waitFor(() => expect(bell).toHaveTextContent("1"));
  });
});
