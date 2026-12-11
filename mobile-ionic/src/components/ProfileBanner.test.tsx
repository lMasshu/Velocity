import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ProfileBanner from "./ProfileBanner";

vi.mock("../services/apiClient", () => ({
  apiClient: { resolveUrl: (url: string) => `https://api.test${url}` },
}));

describe("ProfileBanner", () => {
  it("dessine la bannière France, décorative", () => {
    const { container } = render(
      <ProfileBanner banner={{ id: "banner-france", imageUrl: null }} />,
    );

    const banner = container.firstElementChild;
    expect(banner).toHaveClass("sq-profile-banner", "is-france");
    expect(banner).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg linearGradient")).not.toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("affiche l'image d'un événement, puis le visuel neutre si elle ne se charge plus", () => {
    const { container } = render(
      <ProfileBanner
        banner={{ id: "banner-event-1", imageUrl: "/api/raids/1/image?v=2" }}
      />,
    );

    const image = container.querySelector("img");
    expect(image).toHaveAttribute(
      "src",
      "https://api.test/api/raids/1/image?v=2",
    );
    fireEvent.error(image!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.firstElementChild).toHaveClass("is-event");
  });

  it("prend le visuel neutre pour un événement sans image", () => {
    const { container } = render(
      <ProfileBanner banner={{ id: "banner-event-1", imageUrl: null }} />,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
