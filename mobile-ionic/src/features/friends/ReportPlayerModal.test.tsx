import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReportPlayerModal from "./ReportPlayerModal";
import { apiClient } from "../../services/apiClient";

vi.mock("@ionic/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ionic/react")>()),
  IonModal: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
    isOpen ? <div role="dialog">{children}</div> : null,
}));

function renderModal(onReported = vi.fn()) {
  render(
    <ReportPlayerModal
      isOpen
      playerId="lea"
      username="Léa"
      onClose={vi.fn()}
      onReported={onReported}
    />,
  );
  return onReported;
}

const submit = () =>
  screen.getByRole("button", { name: "Envoyer le signalement" });

describe("signaler un joueur", () => {
  afterEach(() => vi.restoreAllMocks());

  it("propose les motifs et n'envoie rien tant qu'aucun n'est choisi", () => {
    renderModal();
    for (const label of [
      "Harcèlement",
      "Propos haineux ou insultes",
      "Photo ou pseudo inapproprié",
      "Usurpation d'identité",
      "Spam ou arnaque",
      "Triche (sorties falsifiées)",
      "Autre",
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(submit()).toBeDisabled();
  });

  it("le motif « Autre » exige des précisions", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Autre"));
    expect(submit()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Précise le motif"), {
      target: { value: "Pseudo trompeur" },
    });
    expect(submit()).toBeEnabled();
  });

  it("envoie le motif et les précisions sans espaces superflus", async () => {
    const report = vi.spyOn(apiClient, "reportPlayer").mockResolvedValue();
    const onReported = renderModal();
    fireEvent.click(screen.getByLabelText("Triche (sorties falsifiées)"));
    fireEvent.change(screen.getByLabelText("Précisions (facultatif)"), {
      target: { value: "  Sortie à 80 km/h en courant  " },
    });
    fireEvent.click(submit());
    await vi.waitFor(() => expect(onReported).toHaveBeenCalledOnce());
    expect(report).toHaveBeenCalledWith(
      "lea",
      "cheating",
      "Sortie à 80 km/h en courant",
    );
  });

  it("garde la saisie et prévient si l'envoi échoue", async () => {
    vi.spyOn(apiClient, "reportPlayer").mockRejectedValue(
      new Error("hors ligne"),
    );
    const onReported = renderModal();
    fireEvent.click(screen.getByLabelText("Spam ou arnaque"));
    fireEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Signalement non envoyé",
    );
    expect(screen.getByLabelText("Spam ou arnaque")).toBeChecked();
    expect(onReported).not.toHaveBeenCalled();
  });
});
