import { IonBackButton, IonButton } from "@ionic/react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getIonButtonByLabel, queryAllIonButtonsByLabel } from "./ionButtons";

/** Attend qu'Ionic ait hydraté le bouton : son bouton natif existe alors dans son shadow DOM. */
async function waitForHydration(button: HTMLElement) {
  await waitFor(() =>
    expect(button.shadowRoot?.querySelector('[part="native"]')).not.toBeNull(),
  );
}

describe("libellés des boutons Ionic", () => {
  it("trouve un bouton avant comme après son hydratation", async () => {
    render(<IonButton aria-label="Paramètres">P</IonButton>);
    const button = getIonButtonByLabel("Paramètres");

    await waitForHydration(button);

    // Le libellé a quitté l'hôte : getByLabelText ne trouve plus le bouton (#129).
    expect(screen.queryByLabelText("Paramètres")).toBeNull();
    expect(getIonButtonByLabel("Paramètres")).toBe(button);
  });

  it("suit le libellé que React change après l'hydratation", async () => {
    const { rerender } = render(<IonButton aria-label="Messages">M</IonButton>);
    await waitForHydration(getIonButtonByLabel("Messages"));

    rerender(
      <IonButton aria-label="Messages, 2 messages non lus">M</IonButton>,
    );

    // Le bouton natif garde l'ancien libellé jusqu'au rendu suivant d'Ionic : l'hôte prime.
    expect(
      getIonButtonByLabel("Messages, 2 messages non lus"),
    ).toHaveTextContent("M");
    expect(queryAllIonButtonsByLabel("Messages")).toHaveLength(0);
  });

  it("lit aussi le bouton retour d'Ionic", async () => {
    render(
      <IonBackButton defaultHref="/accueil" text="" aria-label="Retour" />,
    );
    const back = getIonButtonByLabel("Retour");

    await waitForHydration(back);

    expect(screen.queryByLabelText("Retour")).toBeNull();
    expect(getIonButtonByLabel("Retour")).toBe(back);
  });

  it("refuse un libellé absent ou porté par plusieurs boutons", () => {
    render(
      <>
        <IonButton aria-label="Suivre Léa">+</IonButton>
        <IonButton aria-label="Suivre Hugo">+</IonButton>
      </>,
    );

    expect(queryAllIonButtonsByLabel(/^Suivre/)).toHaveLength(2);
    expect(() => getIonButtonByLabel(/^Suivre/)).toThrow("2 trouvé(s)");
    expect(() => getIonButtonByLabel("Bloquer")).toThrow("0 trouvé(s)");
  });
});
