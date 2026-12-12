import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";
import { apiClient } from "./apiClient";

export const pushCategories = ["messages", "quests", "raids"] as const;
export type PushCategory = (typeof pushCategories)[number];
export type PushPreferences = Record<
  PushCategory | "messageSender" | "messageContent",
  boolean
>;

interface PushState {
  available: boolean;
  permission: boolean;
  channels: PushCategory[];
  installationId: string;
  secret: string;
  bindingId: string;
  nextBindingId: string;
  activeBinding: string;
  consentPlayer: string;
  revocation: string;
  tap: string;
}

export interface PushMessage {
  peerId: string;
  displayed: boolean;
}

export const nativePush = registerPlugin<{
  readState(): Promise<PushState>;
  askPermission(): Promise<{ granted: boolean }>;
  openSettings(): Promise<void>;
  consent(options: { playerId: string }): Promise<void>;
  token(): Promise<{ token: string }>;
  bind(options: {
    playerId: string;
    bindingId: string;
    installationUrl: string;
  }): Promise<void>;
  disarm(): Promise<void>;
  acknowledge(options: { tap?: boolean; value: string }): Promise<void>;
  setConversation(options: { peerId: string | null }): Promise<void>;
  addListener(
    event: "resume" | "tap" | "tokenChanged",
    callback: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: "message",
    callback: (message: PushMessage) => void,
  ): Promise<PluginListenerHandle>;
}>("StridePush");

export const isAndroidPush = () => Capacitor.getPlatform() === "android";
export const pushMessageEvent = "stride:push-message";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function pushTap(
  raw: string,
  activeBinding: string,
  authenticated: boolean,
) {
  if (!raw || !activeBinding || !authenticated) return null;
  try {
    const { eventId, bindingId } = JSON.parse(raw);
    if (
      bindingId === activeBinding &&
      typeof eventId === "string" &&
      uuid.test(eventId)
    ) {
      return { eventId, bindingId: activeBinding };
    }
  } catch {
    // Un intent externe ou ancien n'est pas une notification de la session.
  }
  return null;
}

export function pushDestination(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("category" in value))
    return null;
  if (value.category === "quests") return "/defis";
  if (
    value.category === "raids" &&
    "raidId" in value &&
    typeof value.raidId === "string" &&
    uuid.test(value.raidId)
  ) {
    return `/defis#raid-${value.raidId}`;
  }
  if (
    value.category === "messages" &&
    "peerId" in value &&
    typeof value.peerId === "string" &&
    uuid.test(value.peerId)
  ) {
    return `/amis/${value.peerId}/messages?boite=accueil`;
  }
  return null;
}

async function retryRevocation(state: PushState): Promise<void> {
  if (!state.revocation) return;
  await apiClient.revokePush(
    state.installationId,
    state.secret,
    state.revocation,
    state.bindingId,
  );
  await nativePush.acknowledge({ value: state.revocation });
}

let sync = Promise.resolve();

export function syncPush(
  playerId: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!isAndroidPush()) return Promise.resolve();
  const version = apiClient.authSessionVersion;
  const stale = () =>
    signal?.aborted || apiClient.authSessionVersion !== version;
  const task = sync.then(async () => {
    if (stale()) return;
    const state = await nativePush.readState();
    await retryRevocation(state);
    if (!state.available || state.consentPlayer !== playerId || stale()) return;
    if (!state.permission && !state.bindingId) return;
    const { token } = await nativePush.token();
    if (stale()) return;
    const { bindingId } = await apiClient.associatePush(
      state.installationId,
      {
        token,
        secret: state.secret,
        channels: state.channels,
        bindingId: state.bindingId || null,
        nextBindingId: state.nextBindingId,
      },
      signal,
    );
    try {
      if (stale()) throw new Error("Session terminée");
      await nativePush.bind({
        playerId,
        bindingId,
        installationUrl: apiClient.resolveUrl(
          `/api/push/installations/${state.installationId}`,
        ),
      });
    } catch (error) {
      const current = await nativePush.readState();
      if (current.revocation === bindingId)
        await retryRevocation(current).catch(() => undefined);
      throw error;
    }
  });
  sync = task.catch(() => undefined);
  return task;
}

export async function disarmPush(): Promise<void> {
  if (!isAndroidPush()) return;
  await nativePush.disarm();
  const state = await nativePush.readState();
  void retryRevocation(state).catch(() => undefined);
}
