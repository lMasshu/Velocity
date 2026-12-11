import type { LivePaceState } from "./livePace";

/** Durée pendant laquelle un écart doit être mesuré avant la première vibration. */
export const PACE_ALERT_CONFIRM_MS = 3000;
/** Intervalle entre deux signaux tant que l'allure reste hors des bornes. */
export const PACE_ALERT_REPEAT_MS = 3000;
/** Au-delà de cet âge, une mesure n'est plus utilisable. */
export const PACE_ALERT_MAX_AGE_MS = 3000;
/** Écart entre les deux pulsations du signal « trop rapide ». */
export const PACE_ALERT_DOUBLE_GAP_MS = 1000;

export type PaceAlertZone = "in" | "fast" | "slow";

/** Intervalle cible en m/s, bornes incluses. */
export interface PaceAlertTarget {
  minSpeedMps: number;
  maxSpeedMps: number;
}

/** Alerte choisie au départ : cible en m/s et libellé saisi (ex. « 5:00 – 6:00 min/km »). */
export interface PaceAlertConfig {
  unit: "pace" | "speed";
  target: PaceAlertTarget;
  label: string;
}

export type PaceAlertParseResult =
  | { ok: true; target: PaceAlertTarget }
  | { ok: false; reason: "missing" | "invalid" | "order" };

/**
 * Lit une allure (min/km) saisie librement et renvoie le nombre de secondes par km.
 * Tolérante (loi de Postel), car le clavier numérique n'a pas « : » :
 * - « 5 » → 5:00 ; « 530 » ou « 1030 » → 5:30, 10:30 (deux derniers chiffres = secondes) ;
 * - séparateurs « : . , ' ’ h m min » ou espace : « 5:30 », « 5.30 », « 5'30 », « 5 min 30 » ;
 * - un seul chiffre après « . » ou « , » est une décimale : « 5,5 » → 5:30 ;
 *   après un autre séparateur, ce sont des secondes : « 5:5 » → 5:05 ;
 * - suffixes ignorés : « s », « sec », « " », « min/km », « /km ».
 * Refuse les secondes ≥ 60 et l'allure nulle.
 */
export function parsePaceBound(raw: string): number | null {
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/\s*(mi?n\s*)?\/\s*km$/, "")
    .replace(/\s*(sec|s|"|″|”)$/, "")
    .trim();
  let minutes: number;
  let seconds: number;
  const separated = /^(\d{1,2})\s*([:.,'’′h]|mi?n|m|\s)\s*(\d{0,2})$/.exec(
    text,
  );
  if (/^\d{1,2}$/.test(text)) {
    minutes = Number(text);
    seconds = 0;
  } else if (/^\d{3,4}$/.test(text)) {
    minutes = Number(text.slice(0, -2));
    seconds = Number(text.slice(-2));
  } else if (separated) {
    const [, min, separator, sec] = separated;
    minutes = Number(min);
    const decimal =
      (separator === "." || separator === ",") && sec.length === 1;
    seconds = decimal ? Number(sec) * 6 : Number(sec || "0");
  } else {
    return null;
  }
  if (seconds >= 60) return null;
  const total = minutes * 60 + seconds;
  return total > 0 ? total : null;
}

/** Affiche une allure en secondes par km sous la forme « m:ss ». */
export function formatPaceBound(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Accepte une vitesse en km/h, avec point ou virgule décimale. */
export function parseSpeedBound(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const kmh = Number(normalized);
  return Number.isFinite(kmh) && kmh > 0 ? kmh : null;
}

/**
 * Construit l'intervalle cible à partir des deux bornes saisies.
 * Allure : la première borne est la plus rapide (ex. 5:00), la seconde la plus lente (6:00).
 * Vitesse : la première borne est la plus basse (ex. 18), la seconde la plus haute (22).
 */
export function buildPaceAlertTarget(
  unit: "pace" | "speed",
  firstRaw: string,
  secondRaw: string,
): PaceAlertParseResult {
  if (firstRaw.trim() === "" || secondRaw.trim() === "") {
    return { ok: false, reason: "missing" };
  }
  if (unit === "pace") {
    const fastSeconds = parsePaceBound(firstRaw);
    const slowSeconds = parsePaceBound(secondRaw);
    if (fastSeconds === null || slowSeconds === null) {
      return { ok: false, reason: "invalid" };
    }
    if (fastSeconds > slowSeconds) return { ok: false, reason: "order" };
    return {
      ok: true,
      target: {
        minSpeedMps: 1000 / slowSeconds,
        maxSpeedMps: 1000 / fastSeconds,
      },
    };
  }
  const lowKmh = parseSpeedBound(firstRaw);
  const highKmh = parseSpeedBound(secondRaw);
  if (lowKmh === null || highKmh === null) {
    return { ok: false, reason: "invalid" };
  }
  if (lowKmh > highKmh) return { ok: false, reason: "order" };
  return {
    ok: true,
    target: { minSpeedMps: lowKmh / 3.6, maxSpeedMps: highKmh / 3.6 },
  };
}

/** Compare une vitesse à la cible. Les bornes sont incluses. */
export function classifySpeed(
  speedMps: number,
  target: PaceAlertTarget,
): PaceAlertZone {
  if (speedMps < target.minSpeedMps) return "slow";
  if (speedMps > target.maxSpeedMps) return "fast";
  return "in";
}

/** Une mesure GPS telle que la voit le moteur d'alerte. */
export interface PaceAlertSample {
  state: LivePaceState;
  speedMps: number | null;
  timestampMs: number;
}

export type PaceAlertSignal = "fast" | "slow" | null;

export interface PaceAlertState {
  /** Zone hors cible en cours de confirmation (3 s avant le premier signal). */
  pending: { zone: "fast" | "slow"; sinceMs: number } | null;
  /** Signal répété toutes les 3 s tant que la vitesse reste hors cible. */
  repeating: { zone: "fast" | "slow"; nextAtMs: number } | null;
  /** Horodatage de la dernière mesure acceptée, pour rejeter les doublons et l'ordre inversé. */
  lastTimestampMs: number;
}

export function initialPaceAlertState(): PaceAlertState {
  return { pending: null, repeating: null, lastTimestampMs: 0 };
}

/**
 * Avance la machine d'alerte d'une mesure. Renvoie le nouvel état et le signal
 * à jouer maintenant, ou null.
 * - Hors cible : premier signal après 3 s de confirmation, puis un signal toutes les 3 s.
 * - Retour dans la cible : répétition arrêtée immédiatement.
 * - Mesure non utilisable (GPS faible, arrêt, périmée) : tout s'arrête, sans signal.
 */
export function stepPaceAlert(
  previous: PaceAlertState,
  sample: PaceAlertSample,
  target: PaceAlertTarget,
  nowMs: number,
): { state: PaceAlertState; signal: PaceAlertSignal } {
  const { timestampMs } = sample;
  const usable =
    sample.state === "moving" &&
    sample.speedMps !== null &&
    Number.isFinite(sample.speedMps) &&
    sample.speedMps >= 0 &&
    Number.isSafeInteger(timestampMs) &&
    timestampMs > previous.lastTimestampMs &&
    timestampMs <= nowMs &&
    nowMs - timestampMs < PACE_ALERT_MAX_AGE_MS;

  if (!usable) {
    return {
      state: { ...previous, pending: null, repeating: null },
      signal: null,
    };
  }

  const base: PaceAlertState = { ...previous, lastTimestampMs: timestampMs };
  const zone = classifySpeed(sample.speedMps as number, target);

  if (zone === "in") {
    return {
      state: { ...base, pending: null, repeating: null },
      signal: null,
    };
  }

  // Déjà en répétition dans cette direction : signal à chaque échéance de 3 s.
  if (previous.repeating && previous.repeating.zone === zone) {
    if (timestampMs < previous.repeating.nextAtMs) {
      return { state: base, signal: null };
    }
    return {
      state: {
        ...base,
        repeating: {
          zone,
          nextAtMs: previous.repeating.nextAtMs + PACE_ALERT_REPEAT_MS,
        },
      },
      signal: zone,
    };
  }

  // Nouvelle direction (ou première sortie de cible) : confirmation de 3 s.
  // Pendant la confirmation, la répétition précédente est suspendue.
  const pending =
    previous.pending && previous.pending.zone === zone
      ? previous.pending
      : { zone, sinceMs: timestampMs };

  if (timestampMs - pending.sinceMs >= PACE_ALERT_CONFIRM_MS) {
    return {
      state: {
        ...base,
        pending: null,
        repeating: { zone, nextAtMs: timestampMs + PACE_ALERT_REPEAT_MS },
      },
      signal: zone,
    };
  }

  return {
    state: { ...base, pending, repeating: null },
    signal: null,
  };
}

/** Texte affiché sous la cible, identique aux libellés de l'écran de sortie. */
export function paceAlertLabel(zone: PaceAlertZone): string {
  if (zone === "fast") return "Trop rapide";
  if (zone === "slow") return "Trop lent";
  return "Dans la cible";
}

/** État affiché : une zone de cible, ou pourquoi aucune zone n'est donnée. */
export type PaceAlertDisplayZone =
  PaceAlertZone | "stopped" | "weak" | "unavailable";

/**
 * État affiché à partir de la mesure d'allure du moment (même source que l'allure affichée).
 * « À l'arrêt » et « GPS faible » ne déclenchent jamais de signal.
 */
export function paceAlertDisplayState(
  state: LivePaceState,
  speedMps: number | null,
  target: PaceAlertTarget,
): PaceAlertDisplayZone {
  if (state === "moving" && speedMps !== null) {
    return classifySpeed(speedMps, target);
  }
  if (state === "stopped") return "stopped";
  if (state === "weak") return "weak";
  return "unavailable";
}

/** Libellé d'état affiché sur l'écran de sortie, y compris quand la mesure n'est pas fiable. */
export function paceAlertDisplayLabel(
  zone: PaceAlertDisplayZone,
  speedUnit: boolean,
): string {
  if (zone === "stopped") return "À l'arrêt";
  if (zone === "weak") return "Signal GPS faible";
  if (zone === "unavailable") {
    return speedUnit ? "Vitesse indisponible" : "Allure indisponible";
  }
  return paceAlertLabel(zone);
}

/**
 * Motif haptique d'un signal, en durées de pulsation (ms).
 * Trop rapide : deux pulsations séparées de PACE_ALERT_DOUBLE_GAP_MS.
 * Trop lent : une seule pulsation longue.
 */
export function paceAlertPattern(signal: "fast" | "slow"): number[] {
  return signal === "fast" ? [200, 200] : [800];
}
