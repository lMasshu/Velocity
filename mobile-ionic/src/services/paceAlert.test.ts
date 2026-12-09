import { describe, expect, it } from "vitest";
import {
  buildPaceAlertTarget,
  classifySpeed,
  initialPaceAlertState,
  PACE_ALERT_DOUBLE_GAP_MS,
  paceAlertDisplayLabel,
  paceAlertDisplayState,
  paceAlertLabel,
  paceAlertPattern,
  formatPaceBound,
  parsePaceBound,
  parseSpeedBound,
  stepPaceAlert,
  type PaceAlertSample,
  type PaceAlertState,
  type PaceAlertTarget,
} from "./paceAlert";

// Course 5:00–6:00 min/km : 2,78 à 3,33 m/s.
const RUN = buildPaceAlertTarget("pace", "5:00", "6:00");
// Vélo 18–22 km/h : 5 à 6,11 m/s.
const BIKE = buildPaceAlertTarget("speed", "18", "22");

function target(
  result: ReturnType<typeof buildPaceAlertTarget>,
): PaceAlertTarget {
  if (!result.ok) throw new Error(`cible invalide : ${result.reason}`);
  return result.target;
}

const runTarget = target(RUN);

/**
 * Enchaîne des mesures à 1 Hz à partir de t = 1 s (le premier point à t = 0
 * serait rejeté : l'horodatage doit être strictement croissant).
 * `null` = mesure non utilisable (GPS faible). La mesure i a lieu à t = (i + 1) s.
 */
function feed(
  speeds: (number | null)[],
  tgt: PaceAlertTarget = runTarget,
  start: PaceAlertState = initialPaceAlertState(),
  startMs = 1000,
) {
  let state = start;
  const signals: (string | null)[] = [];
  speeds.forEach((speed, index) => {
    const timestampMs = startMs + index * 1000;
    const sample: PaceAlertSample = {
      state: speed === null ? "weak" : "moving",
      speedMps: speed,
      timestampMs,
    };
    const result = stepPaceAlert(state, sample, tgt, timestampMs);
    state = result.state;
    signals.push(result.signal);
  });
  return { state, signals, fired: signals.filter((s) => s !== null) };
}

/** Indices des mesures qui ont déclenché un signal. */
function firedAt(signals: (string | null)[]): number[] {
  return signals.flatMap((s, index) => (s === null ? [] : [index]));
}

const FAST = 3.5; // plus rapide que 3,33 m/s
const SLOW = 2.6; // plus lent que 2,78 m/s
const IN = 3.0; // dans la cible

describe("parsePaceBound / parseSpeedBound", () => {
  it("accepte les allures sous des formes variées", () => {
    expect(parsePaceBound("5:00")).toBe(300);
    expect(parsePaceBound("6:10")).toBe(370);
    expect(parsePaceBound("5")).toBe(300);
    expect(parsePaceBound("530")).toBe(330);
    expect(parsePaceBound("1030")).toBe(630);
    expect(parsePaceBound("5.30")).toBe(330);
    expect(parsePaceBound("5,30")).toBe(330);
    expect(parsePaceBound("5,5")).toBe(330);
    expect(parsePaceBound("5:5")).toBe(305);
    expect(parsePaceBound("5'30\"")).toBe(330);
    expect(parsePaceBound("5 30")).toBe(330);
    expect(parsePaceBound("5 min 30")).toBe(330);
    expect(parsePaceBound("5m30s")).toBe(330);
    expect(parsePaceBound(" 5:30 min/km ")).toBe(330);
    expect(parsePaceBound("5:")).toBe(300);
  });

  it("refuse les allures impossibles ou illisibles", () => {
    expect(parsePaceBound("5:60")).toBeNull();
    expect(parsePaceBound("575")).toBeNull();
    expect(parsePaceBound("0:00")).toBeNull();
    expect(parsePaceBound("0")).toBeNull();
    expect(parsePaceBound("")).toBeNull();
    expect(parsePaceBound("abc")).toBeNull();
    expect(parsePaceBound("5:30:10")).toBeNull();
    expect(parsePaceBound("12345")).toBeNull();
  });

  it("affiche une allure en m:ss", () => {
    expect(formatPaceBound(330)).toBe("5:30");
    expect(formatPaceBound(305)).toBe("5:05");
    expect(formatPaceBound(630)).toBe("10:30");
  });

  it("accepte les vitesses avec virgule ou point, et refuse le reste", () => {
    expect(parseSpeedBound("18,5")).toBe(18.5);
    expect(parseSpeedBound("22.5")).toBe(22.5);
    expect(parseSpeedBound("0")).toBeNull();
    expect(parseSpeedBound("-3")).toBeNull();
    expect(parseSpeedBound("12,3,4")).toBeNull();
  });
});

describe("buildPaceAlertTarget", () => {
  it("convertit 5:00–6:00 min/km en m/s", () => {
    const t = target(RUN);
    expect(t.minSpeedMps).toBeCloseTo(1000 / 360, 5);
    expect(t.maxSpeedMps).toBeCloseTo(1000 / 300, 5);
  });

  it("convertit 18–22 km/h en m/s", () => {
    const t = target(BIKE);
    expect(t.minSpeedMps).toBeCloseTo(5, 5);
    expect(t.maxSpeedMps).toBeCloseTo(22 / 3.6, 5);
  });

  it("refuse les bornes manquantes, mal formées ou dans le désordre", () => {
    expect(buildPaceAlertTarget("pace", "", "6:00")).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(buildPaceAlertTarget("speed", "18", "  ")).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(buildPaceAlertTarget("pace", "5:00", "6:75")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(buildPaceAlertTarget("pace", "6:00", "5:00")).toEqual({
      ok: false,
      reason: "order",
    });
    expect(buildPaceAlertTarget("speed", "22", "18")).toEqual({
      ok: false,
      reason: "order",
    });
  });

  it("accepte une cible d'un seul point (bornes égales)", () => {
    expect(buildPaceAlertTarget("speed", "20", "20").ok).toBe(true);
  });
});

describe("classifySpeed (bornes incluses)", () => {
  it("classe 4:50 comme trop rapide et 6:10 comme trop lent", () => {
    expect(classifySpeed(1000 / 290, runTarget)).toBe("fast");
    expect(classifySpeed(1000 / 370, runTarget)).toBe("slow");
  });

  it("classe 23 km/h trop rapide et 17 km/h trop lent à vélo", () => {
    expect(classifySpeed(23 / 3.6, target(BIKE))).toBe("fast");
    expect(classifySpeed(17 / 3.6, target(BIKE))).toBe("slow");
  });

  it("garde les bornes exactes dans la cible", () => {
    expect(classifySpeed(runTarget.minSpeedMps, runTarget)).toBe("in");
    expect(classifySpeed(runTarget.maxSpeedMps, runTarget)).toBe("in");
  });
});

describe("stepPaceAlert", () => {
  it("ne signale pas un écart de moins de 3 s", () => {
    const { fired } = feed([FAST, FAST, IN]);
    expect(fired).toEqual([]);
  });

  it("signale après 3 s hors cible, puis toutes les 3 s tant que ça dure", () => {
    // Premier signal à t = 4 s (index 3), répétitions à t = 7 s et t = 10 s.
    const { signals } = feed([
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
    ]);
    expect(firedAt(signals)).toEqual([3, 6, 9]);
    expect(signals[3]).toBe("fast");
  });

  it("répète aussi le signal « trop lent »", () => {
    const { signals } = feed([
      SLOW,
      SLOW,
      SLOW,
      SLOW,
      SLOW,
      SLOW,
      SLOW,
      SLOW,
      SLOW,
    ]);
    expect(firedAt(signals)).toEqual([3, 6]);
    expect(signals[6]).toBe("slow");
  });

  it("s'arrête dès que l'allure revient dans la cible", () => {
    const { signals } = feed([
      FAST,
      FAST,
      FAST,
      FAST, // signal à l'index 3
      IN, // retour dans la cible : plus de répétition
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST,
      FAST, // nouvelle confirmation de 3 s
    ]);
    // Nouveau premier signal à l'index 8 (3 s après le début du nouvel écart), puis 11.
    expect(firedAt(signals)).toEqual([3, 8, 11]);
  });

  it("un écart bref de moins de 3 s est sans effet", () => {
    const { fired } = feed([FAST, FAST, IN, FAST, FAST, IN, IN]);
    expect(fired).toEqual([]);
  });

  it("un changement de sens suspend la répétition et exige 3 s", () => {
    const { signals } = feed([
      FAST,
      FAST,
      FAST,
      FAST, // signal fast à l'index 3, répétition prévue à l'index 6
      SLOW,
      SLOW,
      SLOW,
      SLOW, // trop lent : confirmation de 3 s
    ]);
    expect(signals[6]).toBeNull(); // pas de « trop rapide » pendant la confirmation
    expect(firedAt(signals)).toEqual([3, 7]);
    expect(signals[7]).toBe("slow");
  });

  it("une mesure inutilisable arrête la répétition, sans signal", () => {
    const { signals } = feed([
      FAST,
      FAST,
      FAST,
      FAST, // signal à l'index 3
      null, // GPS faible : arrêt
      FAST,
      FAST,
      FAST,
      FAST, // 3 s à reconstituer
    ]);
    expect(signals[4]).toBeNull();
    expect(firedAt(signals)).toEqual([3, 8]);
  });

  it("refuse une mesure à l'état arrêté ou en attente", () => {
    const sample: PaceAlertSample = {
      state: "stopped",
      speedMps: 0,
      timestampMs: 1000,
    };
    const result = stepPaceAlert(
      initialPaceAlertState(),
      sample,
      runTarget,
      1000,
    );
    expect(result.signal).toBeNull();
    expect(result.state.lastTimestampMs).toBe(0);
  });

  it("refuse les points répétés, hors ordre ou périmés", () => {
    const first = feed([FAST]);
    const repeated = stepPaceAlert(
      first.state,
      { state: "moving", speedMps: FAST, timestampMs: 1000 },
      runTarget,
      2000,
    );
    expect(repeated.state.lastTimestampMs).toBe(1000);
    expect(repeated.signal).toBeNull();

    const stale = stepPaceAlert(
      initialPaceAlertState(),
      { state: "moving", speedMps: FAST, timestampMs: 1000 },
      runTarget,
      10_000,
    );
    expect(stale.state.lastTimestampMs).toBe(0);
    expect(stale.signal).toBeNull();
  });

  it("une mesure dans le futur est refusée", () => {
    const result = stepPaceAlert(
      initialPaceAlertState(),
      { state: "moving", speedMps: FAST, timestampMs: 5000 },
      runTarget,
      1000,
    );
    expect(result.state.lastTimestampMs).toBe(0);
  });

  it("une réinitialisation (pause, fin) repart d'un état neuf", () => {
    const { state, fired } = feed([FAST, FAST, FAST, FAST, FAST, FAST]);
    expect(fired).toEqual(["fast"]);
    expect(state.repeating?.zone).toBe("fast");

    const restarted = feed(
      [FAST, FAST, FAST, FAST, FAST, FAST],
      runTarget,
      initialPaceAlertState(),
      100_000,
    );
    expect(restarted.fired).toEqual(["fast"]);
  });
});

describe("présentation", () => {
  it("donne les libellés de l'écran de sortie", () => {
    expect(paceAlertLabel("in")).toBe("Dans la cible");
    expect(paceAlertLabel("fast")).toBe("Trop rapide");
    expect(paceAlertLabel("slow")).toBe("Trop lent");
  });

  it("affiche « indisponible » avec la bonne unité quand la mesure n'est pas fiable", () => {
    expect(paceAlertDisplayLabel("unavailable", false)).toBe(
      "Allure indisponible",
    );
    expect(paceAlertDisplayLabel("unavailable", true)).toBe(
      "Vitesse indisponible",
    );
    expect(paceAlertDisplayLabel("fast", false)).toBe("Trop rapide");
  });

  it("distingue arrêt, GPS faible et allure indisponible", () => {
    expect(paceAlertDisplayLabel("stopped", false)).toBe("À l'arrêt");
    expect(paceAlertDisplayLabel("weak", false)).toBe("Signal GPS faible");
    expect(paceAlertDisplayLabel("unavailable", false)).toBe(
      "Allure indisponible",
    );
  });

  it("calcule l'état affiché depuis la mesure d'allure du moment", () => {
    expect(paceAlertDisplayState("moving", FAST, runTarget)).toBe("fast");
    expect(paceAlertDisplayState("moving", IN, runTarget)).toBe("in");
    expect(paceAlertDisplayState("stopped", 0, runTarget)).toBe("stopped");
    expect(paceAlertDisplayState("weak", null, runTarget)).toBe("weak");
    expect(paceAlertDisplayState("unavailable", null, runTarget)).toBe(
      "unavailable",
    );
    // En mouvement sans vitesse connue : pas d'état fiable.
    expect(paceAlertDisplayState("moving", null, runTarget)).toBe(
      "unavailable",
    );
  });

  it("trop rapide : deux pulsations à 1 s d'écart ; trop lent : une pulsation longue", () => {
    expect(paceAlertPattern("fast")).toEqual([200, 200]);
    expect(paceAlertPattern("slow")).toEqual([800]);
    expect(PACE_ALERT_DOUBLE_GAP_MS).toBe(1000);
  });
});
