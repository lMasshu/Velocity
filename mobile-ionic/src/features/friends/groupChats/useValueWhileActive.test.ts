import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useValueWhileActive } from "./useValueWhileActive";

describe("valeur suivie tant que la page est affichée", () => {
  it("suit la valeur de la page affichée et garde la dernière une fois quittée", () => {
    const { result, rerender } = renderHook(
      ({ value, active }) => useValueWhileActive(value, active),
      { initialProps: { value: "groups", active: true } },
    );
    expect(result.current).toBe("groups");

    rerender({ value: "conversations", active: true });
    expect(result.current).toBe("conversations");

    // Page quittée : l'adresse de la page suivante ne change plus rien.
    rerender({ value: "groups", active: false });
    expect(result.current).toBe("conversations");

    rerender({ value: "groups", active: true });
    expect(result.current).toBe("groups");
  });
});
