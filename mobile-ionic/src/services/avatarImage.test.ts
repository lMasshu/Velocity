import { describe, expect, it } from "vitest";
import {
  AVATAR_SOURCE_MAX_BYTES,
  AvatarImageError,
  centerSquare,
  checkAvatarFile,
} from "./avatarImage";

describe("centerSquare", () => {
  it("garde le centre d'une photo en paysage ou en portrait", () => {
    expect(centerSquare(4000, 3000)).toEqual({ x: 500, y: 0, size: 3000 });
    expect(centerSquare(1080, 1920)).toEqual({ x: 0, y: 420, size: 1080 });
  });

  it("image déjà carrée : rien à couper", () => {
    expect(centerSquare(256, 256)).toEqual({ x: 0, y: 0, size: 256 });
  });
});

describe("checkAvatarFile", () => {
  it("accepte les photos courantes", () => {
    expect(() =>
      checkAvatarFile({ type: "image/jpeg", size: 3_000_000 }),
    ).not.toThrow();
    expect(() =>
      checkAvatarFile({ type: "image/png", size: 10 }),
    ).not.toThrow();
  });

  it("refuse ce qui n'est pas une image, le SVG et les fichiers trop lourds", () => {
    expect(() =>
      checkAvatarFile({ type: "application/pdf", size: 10 }),
    ).toThrow(AvatarImageError);
    expect(() => checkAvatarFile({ type: "image/svg+xml", size: 10 })).toThrow(
      AvatarImageError,
    );
    expect(() =>
      checkAvatarFile({
        type: "image/jpeg",
        size: AVATAR_SOURCE_MAX_BYTES + 1,
      }),
    ).toThrow(/trop lourde/);
  });
});
