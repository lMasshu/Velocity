import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DUEL_CLOCK_INTERVAL_MS,
  useDeadlineRefresh,
  useDuelClock,
} from "./duelClock";

/** Horloge et relecture aux échéances, comme les monte TeamDuels. */
function useClockedRefresh(
  deadlines: readonly number[],
  active: boolean,
  refresh: () => void,
): number {
  const now = useDuelClock(active);
  useDeadlineRefresh(deadlines, now, active, refresh);
  return now;
}

describe("horloge des duels", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 6, 12, 0));
  });

  afterEach(() => vi.useRealTimers());

  it("avance toutes les 30 s tant que la page est affichée, puis dès son retour", () => {
    const start = Date.now();
    const { result, rerender } = renderHook(
      ({ active }) => useDuelClock(active),
      { initialProps: { active: true } },
    );
    expect(result.current).toBe(start);

    act(() => vi.advanceTimersByTime(DUEL_CLOCK_INTERVAL_MS));
    expect(result.current).toBe(start + DUEL_CLOCK_INTERVAL_MS);

    rerender({ active: false });
    act(() => vi.advanceTimersByTime(5 * DUEL_CLOCK_INTERVAL_MS));
    expect(result.current).toBe(start + DUEL_CLOCK_INTERVAL_MS);

    rerender({ active: true });
    expect(result.current).toBe(start + 6 * DUEL_CLOCK_INTERVAL_MS);
  });

  it("relit une seule fois par échéance passée", () => {
    const refresh = vi.fn();
    const first = Date.now() + 45_000;
    const second = Date.now() + 100_000;
    renderHook(() => useClockedRefresh([first, second], true, refresh));

    act(() => vi.advanceTimersByTime(DUEL_CLOCK_INTERVAL_MS));
    expect(refresh).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(DUEL_CLOCK_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledOnce();

    act(() => vi.advanceTimersByTime(DUEL_CLOCK_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledOnce();

    act(() => vi.advanceTimersByTime(DUEL_CLOCK_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(2);

    act(() => vi.advanceTimersByTime(10 * DUEL_CLOCK_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("attend le retour sur la page pour relire", () => {
    const refresh = vi.fn();
    const deadline = Date.now() + 45_000;
    const { rerender } = renderHook(
      ({ active }) => useClockedRefresh([deadline], active, refresh),
      { initialProps: { active: false } },
    );

    act(() => vi.advanceTimersByTime(4 * DUEL_CLOCK_INTERVAL_MS));
    expect(refresh).not.toHaveBeenCalled();

    rerender({ active: true });
    expect(refresh).toHaveBeenCalledOnce();
  });
});
