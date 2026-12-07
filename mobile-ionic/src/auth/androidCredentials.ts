import { Capacitor, registerPlugin } from "@capacitor/core";

type CredentialResult =
  | { type: "password"; id: string; password: string }
  | { type: "google"; idToken: string }
  | { type: "passkey"; response: string }
  | { type: "cancelled" | "noCredential" | "unavailable" };

export const androidCredentials = registerPlugin<{
  getCredential(options?: {
    password: boolean;
    googleOnly?: boolean;
    googleClientId?: string;
    googleNonce?: string;
    passkey?: string;
  }): Promise<CredentialResult>;
  supportsPasskeys(): Promise<{ supported: boolean }>;
  createPasskey(options: { requestJson: string }): Promise<CredentialResult>;
  createPassword(options: { id: string; password: string }): Promise<void>;
  clearCredentialState(): Promise<void>;
}>("StrideCredentials");

export function hasAndroidCredentials(): boolean {
  return (
    Capacitor.getPlatform() === "android" &&
    Capacitor.isPluginAvailable("StrideCredentials")
  );
}

export function canUseAndroidPasswords(): boolean {
  return (
    import.meta.env.VITE_ANDROID_PASSWORD_CREDENTIALS === "true" &&
    hasAndroidCredentials()
  );
}

export function androidGoogleClientId(): string | undefined {
  return hasAndroidCredentials()
    ? import.meta.env.VITE_ANDROID_GOOGLE_CLIENT_ID
    : undefined;
}

export function androidPasskeysConfigured(): boolean {
  return (
    import.meta.env.VITE_ANDROID_PASSKEYS === "true" && hasAndroidCredentials()
  );
}
