import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import TopBar from "./TopBar";
import { withAuth } from "../test/authTestUtils";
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
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(<TopBar title="Test Title" />)}
      </IonReactRouter>,
    );

    expect(screen.getByText("Test Title")).toBeInTheDocument();
    expect(screen.getByLabelText("Mon Profil")).toHaveTextContent("L");
    expect(screen.getByLabelText("Messages")).toBeInTheDocument();
    expect(screen.getByLabelText(/Notifications/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Activer le mode/i)).toBeNull();
    fireEvent.click(screen.getByLabelText("Paramètres"));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/parametres");
    });
  });

  it("accueille le contenu propre à la page sous la barre de navigation", () => {
    const { container } = render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(
          <TopBar title="Amis" className="friends-header">
            <div data-testid="contenu-page">Recherche</div>
          </TopBar>,
        )}
      </IonReactRouter>,
    );

    const header = container.querySelector("ion-header");
    expect(header).toHaveClass("top-bar", "friends-header");
    expect(header?.lastElementChild).toBe(screen.getByTestId("contenu-page"));
    expect(screen.getByLabelText("Paramètres")).toBeInTheDocument();
  });

  it("affiche le badge de messages à l’ouverture et mène à la boîte de réception", async () => {
    const count = vi
      .spyOn(apiClient, "getUnreadMessageCount")
      .mockResolvedValue(2);
    try {
      render(
        <MessageUnreadProvider>
          <IonReactRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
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
        <IonReactRouter
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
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
