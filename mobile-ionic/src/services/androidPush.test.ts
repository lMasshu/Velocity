import { describe, expect, it } from "vitest";
import { pushDestination, pushTap } from "./androidPush";

const eventId = "e07bfa7b-7783-4896-aa01-b984588e5876";
const bindingId = "a7865ccf-c284-44a4-b371-f1c051462e41";
const peerId = "66fd9c72-a760-4af9-9b97-6cf4b27af761";

describe("ouverture d’une notification Android", () => {
  it("ignore une interaction associée à un ancien compte", () => {
    const raw = JSON.stringify({ eventId, bindingId });
    expect(pushTap(raw, "", true)).toBeNull();
    expect(pushTap(raw, bindingId, false)).toBeNull();
    expect(pushTap(raw, bindingId, true)).toEqual({ eventId, bindingId });
  });

  it("construit uniquement les destinations autorisées", () => {
    expect(pushDestination({ category: "messages", peerId })).toBe(
      `/amis/${peerId}/messages?boite=accueil`,
    );
    expect(pushDestination({ category: "raids", raidId: peerId })).toBe(
      `/defis#raid-${peerId}`,
    );
    expect(pushDestination({ category: "quests" })).toBe("/defis");
    expect(
      pushDestination({ category: "messages", peerId: "https://example.com" }),
    ).toBeNull();
  });
});
