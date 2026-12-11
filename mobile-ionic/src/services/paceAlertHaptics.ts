import { Haptics } from "@capacitor/haptics";
import { PACE_ALERT_DOUBLE_GAP_MS, paceAlertPattern } from "./paceAlert";

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Joue le motif d'un écart : pulsations séparées par un court silence.
 * Un échec haptique (appareil sans vibration, web) ne doit jamais interrompre la sortie.
 */
export async function vibratePaceAlert(signal: "fast" | "slow"): Promise<void> {
  const pattern = paceAlertPattern(signal);
  try {
    for (let index = 0; index < pattern.length; index += 1) {
      await Haptics.vibrate({ duration: pattern[index] });
      if (index < pattern.length - 1) await wait(PACE_ALERT_DOUBLE_GAP_MS);
    }
  } catch {
    // Retour visuel conservé : l'écran affiche toujours l'état.
  }
}
