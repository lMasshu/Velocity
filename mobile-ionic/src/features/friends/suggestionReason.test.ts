import { describe, expect, it } from "vitest";
import type { PublicPlayerDto } from "../../services/apiClient";
import { suggestionReason } from "./suggestionReason";

const lea: PublicPlayerDto = {
  id: "lea",
  username: "Lea",
  level: 3,
  experience: 2000,
  createdAt: "2026-11-01T00:00:00.000Z",
};

describe("suggestionReason", () => {
  it("accorde le nombre de sorties dans la zone", () => {
    expect(
      suggestionReason({ ...lea, reason: "main-zone", activityCount: 1 }).label,
    ).toBe("Court dans ta ville · 1 sortie");
    expect(
      suggestionReason({ ...lea, reason: "last-zone", activityCount: 4 }).label,
    ).toBe("Près de ta dernière sortie · 4 sorties");
  });

  it("nomme un ami commun et compte les autres", () => {
    const viaFriends = (mutualCount: number) =>
      suggestionReason({
        ...lea,
        reason: "mutual-friends",
        mutualCount,
        viaUsername: "Hugo",
      }).label;
    expect(viaFriends(1)).toBe("Suivi par Hugo");
    expect(viaFriends(2)).toBe("Suivi par Hugo et 1 autre");
    expect(viaFriends(5)).toBe("Suivi par Hugo et 4 autres");
  });
});
