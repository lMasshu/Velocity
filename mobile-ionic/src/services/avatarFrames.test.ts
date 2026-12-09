import { describe, expect, it } from "vitest";
import { AVATAR_FRAMES, avatarFrame } from "./avatarFrames";

describe("cadres d'avatar", () => {
  it("ont tous la même taille", () => {
    const extents = Object.values(AVATAR_FRAMES).map(({ extent }) => extent);
    expect(new Set(extents)).toEqual(new Set([46]));
  });

  it("ne dessinent rien hors de leur taille commune ni sur la photo", () => {
    for (const { extent, elements } of Object.values(AVATAR_FRAMES)) {
      for (const { tag, attrs } of elements) {
        const radii =
          tag === "circle"
            ? [Number(attrs.r)]
            : [
                ...String(attrs.points ?? attrs.d).matchAll(
                  /(-?[\d.]+),(-?[\d.]+)/g,
                ),
              ].map(([, x, y]) => Math.hypot(Number(x) - 50, Number(y) - 50));
        expect(radii.length).toBeGreaterThan(0);
        for (const radius of radii) {
          expect(radius).toBeGreaterThanOrEqual(34);
          expect(radius).toBeLessThanOrEqual(extent);
        }
      }
    }
  });

  it("ne voilent pas la photo : seules les pointes sans contour sont pleines", () => {
    for (const { elements } of Object.values(AVATAR_FRAMES)) {
      for (const { attrs } of elements) {
        expect(attrs.fillOpacity).toBeUndefined();
        if (attrs.fill !== undefined) {
          expect(attrs).toMatchObject({ fill: "currentColor", stroke: "none" });
        }
      }
    }
  });

  it("s'épaississent d'un cadre à l'autre, sauf le cristal, plus chargé et plus fin", () => {
    const mainStroke = (id: string) =>
      Math.max(
        ...AVATAR_FRAMES[id].elements
          .map(({ attrs }) => Number(attrs.strokeWidth))
          .filter((width) => width > 0),
      );
    const progression = Object.keys(AVATAR_FRAMES)
      .filter((id) => id !== "frame-objectives-15")
      .map(mainStroke);
    for (let i = 1; i < progression.length; i++) {
      expect(progression[i]).toBeGreaterThan(progression[i - 1]);
    }
    expect(progression.at(-1)! / progression[0]).toBeCloseTo(2);
    expect(mainStroke("frame-objectives-15")).toBeLessThan(
      mainStroke("frame-level-100") / 1.5,
    );
  });

  it("ignorent un identifiant inconnu ou hérité", () => {
    expect(avatarFrame(null)).toBeNull();
    expect(avatarFrame(undefined)).toBeNull();
    expect(avatarFrame("frame-inconnu")).toBeNull();
    expect(avatarFrame("constructor")).toBeNull();
    expect(avatarFrame("frame-level-5")?.rarity).toBe("common");
  });
});
