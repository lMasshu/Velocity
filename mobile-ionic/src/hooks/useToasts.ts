import { createContext, useContext } from "react";
export interface ToastInput {
  message: string;
  tone?: "info" | "success" | "error";
  action?: { label: string; run: () => void };
}
export interface ToastApi {
  showToast(input: ToastInput): string;
  dismissToast(id: string): void;
}
export const ToastContext = createContext<ToastApi>({
  showToast: () => "",
  dismissToast: () => {},
});
export const useToasts = (): ToastApi => useContext(ToastContext);
