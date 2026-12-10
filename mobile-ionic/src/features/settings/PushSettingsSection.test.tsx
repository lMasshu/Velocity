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
  IonToggle: ({
    children,
    checked,
    disabled,
    onIonChange,
  }: {
    children: string;
    checked: boolean;
    disabled: boolean;
    onIonChange: (event: { detail: { checked: boolean } }) => void;
  }) => (
    <label>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) =>
          onIonChange({ detail: { checked: event.target.checked } })
        }
      />
      {children}
    </label>
  ),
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
    name: "Afficher le nom de l’expéditeur",
  });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.preferences).toHaveBeenCalledWith({ messageSender: true }),
  );
  expect(mocks.permission).not.toHaveBeenCalled();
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
