import { Capacitor, registerPlugin } from "@capacitor/core";

type PasswordResult =
  | { type: "password"; id: string; password: string }
  | { type: "cancelled" | "noCredential" | "unavailable" };

export const androidCredentials = registerPlugin<{
  getCredential(): Promise<PasswordResult>;
  createPassword(options: { id: string; password: string }): Promise<void>;
  clearCredentialState(): Promise<void>;
}>("StrideCredentials");

export function canUseAndroidPasswords(): boolean {
  return (
    import.meta.env.VITE_ANDROID_PASSWORD_CREDENTIALS === "true" &&
    Capacitor.getPlatform() === "android" &&
    Capacitor.isPluginAvailable("StrideCredentials")
  );
}
