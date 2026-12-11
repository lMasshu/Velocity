import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { MessageUnreadCountsDto } from "../../../services/groupChatsDto";
import type { MessagesTab } from "./groupChatPaths";
import MessagesTabs from "./MessagesTabs";

/** Onglets contrôlés, comme dans l'écran Messages. */
function ControlledTabs({
  initialTab = "conversations",
  unread = null,
  onChange = () => undefined,
}: {
  initialTab?: MessagesTab;
  unread?: MessageUnreadCountsDto | null;
  onChange?: (tab: MessagesTab) => void;
}) {
  const [tab, setTab] = useState<MessagesTab>(initialTab);
  return (
    <MessagesTabs
      activeTab={tab}
      onChange={(next) => {
        onChange(next);
        setTab(next);
      }}
      unread={unread}
      idPrefix="test"
    />
  );
}

describe("onglets de l'écran Messages", () => {
  it("présente deux onglets nommés, reliés à leurs panneaux", () => {
    render(<ControlledTabs />);

    expect(
      screen.getByRole("tablist", { name: "Sections de la messagerie" }),
    ).toBeInTheDocument();
    const conversations = screen.getByRole("tab", { name: "Conversations" });
    const groups = screen.getByRole("tab", { name: "Groupes" });
    expect(conversations).toHaveAttribute("aria-selected", "true");
    expect(conversations).toHaveAttribute("tabindex", "0");
    expect(conversations).toHaveAttribute(
      "aria-controls",
      "test-panel-conversations",
    );
    expect(groups).toHaveAttribute("aria-selected", "false");
    expect(groups).toHaveAttribute("tabindex", "-1");
    expect(groups).toHaveAttribute("id", "test-tab-groups");
  });

  it("change d'onglet au clic", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledTabs onChange={onChange} />);

    await user.click(screen.getByRole("tab", { name: "Groupes" }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith("groups");
    expect(screen.getByRole("tab", { name: "Groupes" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("se parcourt au clavier, focus compris", async () => {
    const user = userEvent.setup();
    render(<ControlledTabs />);
    const conversations = screen.getByRole("tab", { name: "Conversations" });
    const groups = screen.getByRole("tab", { name: "Groupes" });

    conversations.focus();
    await user.keyboard("{ArrowRight}");
    expect(groups).toHaveFocus();
    expect(groups).toHaveAttribute("aria-selected", "true");

    // La flèche boucle d'un bout à l'autre.
    await user.keyboard("{ArrowRight}");
    expect(conversations).toHaveFocus();
    expect(conversations).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowLeft}");
    expect(groups).toHaveFocus();

    await user.keyboard("{Home}");
    expect(conversations).toHaveFocus();

    await user.keyboard("{End}");
    expect(groups).toHaveFocus();
    expect(groups).toHaveAttribute("aria-selected", "true");
  });

  it("porte les non-lus de chaque onglet dans son nom", () => {
    render(
      <ControlledTabs unread={{ unreadCount: 1, groupUnreadCount: 12 }} />,
    );

    const conversations = screen.getByRole("tab", {
      name: "Conversations, 1 message non lu",
    });
    const groups = screen.getByRole("tab", {
      name: "Groupes, 12 messages non lus",
    });
    expect(conversations).toHaveTextContent("1");
    // La pastille visible plafonne à « 9+ » ; le nombre exact reste dans le nom.
    expect(groups.querySelector(".messages-tab-badge")).toHaveTextContent("9+");
  });

  it("n'affiche aucune pastille sans non-lu ou tant que les compteurs sont inconnus", () => {
    const { container, rerender } = render(
      <MessagesTabs
        activeTab="conversations"
        onChange={() => undefined}
        unread={null}
        idPrefix="test"
      />,
    );
    expect(container.querySelector(".messages-tab-badge")).toBeNull();

    rerender(
      <MessagesTabs
        activeTab="conversations"
        onChange={() => undefined}
        unread={{ unreadCount: 0, groupUnreadCount: 2 }}
        idPrefix="test"
      />,
    );
    expect(
      screen.getByRole("tab", { name: "Conversations" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Groupes, 2 messages non lus" }),
    ).toBeInTheDocument();
  });
});
