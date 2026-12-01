import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  isWorkoutInProgress,
  recordEntryPath,
  setWorkoutInProgress,
  useWorkoutInProgress,
} from "./useWorkoutInProgress";

describe("useWorkoutInProgress", () => {
  afterEach(() => setWorkoutInProgress(false));

  it("suit l'état publié par la page d'enregistrement", () => {
    const { result } = renderHook(() => useWorkoutInProgress());
    expect(result.current).toBe(false);

    act(() => setWorkoutInProgress(true));
    expect(result.current).toBe(true);
    expect(isWorkoutInProgress()).toBe(true);

    act(() => setWorkoutInProgress(false));
    expect(result.current).toBe(false);
  });

  it("mène au choix du sport, ou à la sortie en cours", () => {
    expect(recordEntryPath(false)).toBe("/enregistrer/sport");
    expect(recordEntryPath(true)).toBe("/enregistrer");
  });
});
