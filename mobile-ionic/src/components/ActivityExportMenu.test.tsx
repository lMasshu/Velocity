import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ActivityExportMenu from "./ActivityExportMenu";
import ToastHost from "./ToastHost";
import { ApiError, apiClient } from "../services/apiClient";
import { getIonButtonByLabel } from "../test/ionButtons";

// Feuille d'actions Ionic rendue simplement dans jsdom.
vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  type Button = { text: string; disabled?: boolean; handler?: () => void };
  return {
    ...actual,
    IonActionSheet: (props: {
      isOpen: boolean;
      header: string;
      subHeader?: string;
      buttons: Button[];
      onDidDismiss: () => void;
    }) =>
      props.isOpen ? (
        <div role="menu" aria-label={props.header}>
          {props.subHeader && <p>{props.subHeader}</p>}
          {props.buttons.map((button) => (
            <button
              key={button.text}
              disabled={button.disabled}
              onClick={() => {
                button.handler?.();
                props.onDidDismiss();
              }}
            >
              {button.text}
            </button>
          ))}
        </div>
      ) : null,
  };
});

afterEach(() => vi.restoreAllMocks());

function renderMenu(activityId: string) {
  render(
    <ToastHost>
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route
            path="/"
            element={<ActivityExportMenu activityId={activityId} />}
          />
          <Route path="/parametres" element={<h1>Paramètres</h1>} />
        </Routes>
      </MemoryRouter>
    </ToastHost>,
  );
}

// Le menu se rouvre après des await : son ion-button peut alors être hydraté.
const openMenu = () =>
  fireEvent.click(getIonButtonByLabel("Options d’export de la sortie"));

it("propose immédiatement le GPX pendant le chargement du statut Strava", () => {
  vi.spyOn(apiClient, "getStravaExport").mockImplementation(
    () => new Promise(() => {}),
  );
  renderMenu("course-1");
  openMenu();
  expect(
    screen.getByRole("button", { name: "Télécharger le GPX" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Envoyer vers Strava" }),
  ).toBeDisabled();
});

it("signale l’échec du GPX et renvoie vers les paramètres sans compte Strava lié", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
    state: "not-linked",
  });
  const download = vi
    .spyOn(apiClient, "downloadActivityGpx")
    .mockRejectedValue(new Error());
  renderMenu("course-1");
  openMenu();

  expect(await screen.findByText("Aucun compte Strava lié.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Télécharger le GPX" }));
  expect(
    await screen.findByText("Impossible de télécharger le GPX."),
  ).toBeInTheDocument();
  expect(download).toHaveBeenCalledWith("course-1");

  openMenu();
  fireEvent.click(screen.getByRole("button", { name: /connecter strava/i }));
  expect(
    await screen.findByRole("heading", { name: "Paramètres" }),
  ).toBeInTheDocument();
});

it("désactive les deux exports pour une sortie sans tracé GPS", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockRejectedValue(
    new ApiError("Activity has no exportable GPS track", 422),
  );
  renderMenu("course-3");
  openMenu();

  expect(await screen.findByText(/tracé GPS exportable/i)).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Télécharger le GPX" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Envoyer vers Strava" }),
  ).toBeDisabled();
});

it("propose de connecter Strava quand l’envoi est indisponible", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockRejectedValue(
    new ApiError("Strava indisponible.", 503),
  );
  renderMenu("course-4");
  openMenu();

  expect(
    await screen.findByText("Envoi vers Strava indisponible."),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: /connecter strava/i }),
  ).toBeEnabled();
});

it("envoie la course liée, l’annonce et propose de la voir sur Strava", async () => {
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({ state: "ready" });
  const send = vi.spyOn(apiClient, "sendActivityToStrava").mockResolvedValue({
    state: "published",
    activityId: "456",
  });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  renderMenu("course-2");
  openMenu();

  const sendButton = screen.getByRole("button", {
    name: "Envoyer vers Strava",
  });
  await vi.waitFor(() => expect(sendButton).toBeEnabled());
  fireEvent.click(sendButton);

  expect(
    await screen.findByText("Sortie publiée sur Strava."),
  ).toBeInTheDocument();
  expect(send).toHaveBeenCalledOnce();

  openMenu();
  fireEvent.click(
    within(screen.getByRole("menu")).getByRole("button", {
      name: "Voir sur Strava",
    }),
  );
  expect(open).toHaveBeenCalledWith(
    "https://www.strava.com/activities/456",
    "_blank",
  );
});
