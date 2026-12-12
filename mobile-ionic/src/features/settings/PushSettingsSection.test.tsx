import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import PushSettingsSection from "./PushSettingsSection";

const mocks = vi.hoisted(() => ({
  android: vi.fn(),
  preferences: vi.fn(),
  readState: vi.fn(),
  permission: vi.fn(),
  consent: vi.fn(),
  openSettings: vi.fn(),
  sync: vi.fn(),
  version: 1,
}));

vi.mock("@ionic/react", () => ({
  // Comme Ionic, le texte d’aide est hors du libellé et décrit l’interrupteur.
  IonToggle: ({
    children,
    checked,
    disabled,
    helperText,
    onIonChange,
  }: {
    children: string;
    checked: boolean;
    disabled: boolean;
    helperText?: string;
    onIonChange: (event: { detail: { checked: boolean } }) => void;
  }) => {
    const helperId = `aide-${children.replace(/\W+/g, "-")}`;
    return (
      <>
        <label>
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            aria-describedby={helperText ? helperId : undefined}
            onChange={(event) =>
              onIonChange({ detail: { checked: event.target.checked } })
            }
          />
          {children}
        </label>
        {helperText && <span id={helperId}>{helperText}</span>}
      </>
    );
  },
}));

vi.mock("../../services/androidPush", () => ({
  isAndroidPush: mocks.android,
  pushCategories: ["messages", "quests", "raids"],
  syncPush: mocks.sync,
  nativePush: {
    readState: mocks.readState,
    askPermission: mocks.permission,
    addListener: async () => ({ remove: async () => undefined }),
    consent: mocks.consent,
    openSettings: mocks.openSettings,
  },
}));
vi.mock("../../services/apiClient", () => ({
  apiClient: {
    pushPreferences: mocks.preferences,
    get authSessionVersion() {
      return mocks.version;
    },
  },
  ApiError: Error,
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.version = 1;
  mocks.android.mockReturnValue(true);
  mocks.preferences.mockResolvedValue({
    messages: true,
    quests: false,
    raids: false,
    messageSender: false,
    messageContent: false,
  });
  let consent = "";
  mocks.readState.mockImplementation(async () => ({
    available: true,
    permission: false,
    channels: [],
    consentPlayer: consent,
  }));
  mocks.permission.mockResolvedValue({ granted: false });
  mocks.consent.mockImplementation(async () => {
    consent = "player";
  });
  mocks.sync.mockResolvedValue(undefined);
  mocks.openSettings.mockResolvedValue(undefined);
});

it("enregistre le choix d’afficher l’expéditeur sans redemander la permission", async () => {
  render(<PushSettingsSection playerId="player" />);
  await screen.findByRole("button", { name: "Activer sur cet appareil" });
  const toggle = screen.getByRole("checkbox", {
    name: "Nom de l’expéditeur",
  });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.preferences).toHaveBeenCalledWith({ messageSender: true }),
  );
  expect(mocks.permission).not.toHaveBeenCalled();
});

it("n’active le contenu des messages qu’avec le nom de l’expéditeur", async () => {
  render(<PushSettingsSection playerId="player" />);
  await screen.findByRole("button", { name: "Activer sur cet appareil" });
  const content = screen.getByRole("checkbox", {
    name: "Contenu des messages",
  });
  expect(content).not.toBeChecked();
  expect(content).toBeDisabled();
  expect(
    screen.getByRole("group", { name: "Aperçu des messages" }),
  ).toContainElement(content);
  expect(content).toHaveAccessibleDescription(
    "La notification montre tes messages non lus.",
  );

  mocks.preferences.mockResolvedValueOnce({
    messages: true,
    quests: false,
    raids: false,
    messageSender: true,
    messageContent: false,
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Nom de l’expéditeur" }),
  );
  await waitFor(() => expect(content).toBeEnabled());

  mocks.preferences.mockResolvedValueOnce({
    messages: true,
    quests: false,
    raids: false,
    messageSender: true,
    messageContent: true,
  });
  fireEvent.click(content);
  await waitFor(() => expect(content).toBeChecked());
  expect(mocks.preferences).toHaveBeenLastCalledWith({ messageContent: true });
  expect(mocks.permission).not.toHaveBeenCalled();
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("attend le geste d’activation et explique le refus Android", async () => {
  render(<PushSettingsSection playerId="player" />);
  const activate = await screen.findByRole("button", {
    name: "Activer sur cet appareil",
  });
  expect(mocks.permission).not.toHaveBeenCalled();
  fireEvent.click(activate);
  expect(
    await screen.findByText(
      /Autorise les notifications dans Paramètres Android/,
    ),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Ouvrir les paramètres Android" }),
  );
  expect(mocks.openSettings).toHaveBeenCalledOnce();
});

it("ne présente pas de permission ni d’interrupteur Android sur le web", () => {
  mocks.android.mockReturnValue(false);
  render(<PushSettingsSection playerId="player" />);
  expect(screen.queryByRole("heading", { name: "Notifications" })).toBeNull();
  expect(mocks.readState).not.toHaveBeenCalled();
});

it("abandonne une activation si la session change pendant la permission", async () => {
  mocks.permission.mockImplementation(async () => {
    mocks.version += 1;
    return { granted: true };
  });
  render(<PushSettingsSection playerId="player" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Activer sur cet appareil" }),
  );
  await screen.findByRole("button", { name: "Activer sur cet appareil" });
  expect(mocks.consent).not.toHaveBeenCalled();
});
