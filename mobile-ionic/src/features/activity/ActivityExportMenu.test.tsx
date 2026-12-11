import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import ActivityExportMenu from "./ActivityExportMenu";
import ToastHost from "../../components/ToastHost";
import { ApiError, apiClient } from "../../services/apiClient";
import {
  LIBRARY_ROUTES_CHANGED_EVENT,
  type LibraryPublication,
} from "../../services/libraryRoutes";
import type { TracePoint } from "../../services/traceProjection";

// Feuille d'actions, alerte et fenêtre Ionic rendues simplement dans jsdom.
vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  type Button = { text: string; disabled?: boolean; handler?: () => void };
  return {
    ...actual,
    IonAlert: (props: {
      isOpen: boolean;
      header: string;
      buttons: Button[];
      onDidDismiss: () => void;
    }) =>
      props.isOpen ? (
        <div role="alertdialog" aria-label={props.header}>
          {props.buttons.map((button) => (
            <button
              key={button.text}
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
    IonModal: ({
      isOpen,
      children,
    }: {
      isOpen: boolean;
      children: ReactNode;
    }) => (isOpen ? <div role="dialog">{children}</div> : null),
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

/** Tracé complet de la sortie, sous l'aperçu de publication. */
const COORDINATES: TracePoint[] = [
  [2.29, 49.89],
  [2.3, 49.9],
  [2.31, 49.89],
];

function RouteSheet() {
  const { routeId } = useParams();
  return <h1>Fiche {routeId}</h1>;
}

function renderMenu(activityId: string, publication?: LibraryPublication) {
  render(
    <ToastHost>
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route
            path="/"
            element={
              <ActivityExportMenu
                activityId={activityId}
                coordinates={COORDINATES}
                publication={publication}
              />
            }
          />
          <Route
            path="/parametres/applications"
            element={<h1>Paramètres</h1>}
          />
          <Route path="/parcours/:routeId" element={<RouteSheet />} />
        </Routes>
      </MemoryRouter>
    </ToastHost>,
  );
}

const openMenu = () =>
  fireEvent.click(screen.getByLabelText("Options de la sortie"));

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

describe("publication dans la bibliothèque (#203)", () => {
  const ROUTE_ID = "8b7f6a2e-0000-4000-8000-000000000001";
  const menuButton = (name: string | RegExp) =>
    within(screen.getByRole("menu")).getByRole("button", { name });

  function listenToLibrary() {
    const changed = vi.fn();
    window.addEventListener(LIBRARY_ROUTES_CHANGED_EVENT, changed);
    return {
      changed,
      stop: () =>
        window.removeEventListener(LIBRARY_ROUTES_CHANGED_EVENT, changed),
    };
  }

  it("ne propose rien sans état de publication (API antérieure)", () => {
    vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
      state: "ready",
    });
    renderMenu("course-1");
    openMenu();

    expect(
      screen.queryByRole("button", { name: /bibliothèque|parcours publié/i }),
    ).not.toBeInTheDocument();
  });

  it("publie la sortie avec son nom, l'annonce et ouvre la fiche", async () => {
    vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
      state: "ready",
    });
    const preview = vi.spyOn(apiClient, "getRoutePreview").mockResolvedValue([
      [
        [2.295, 49.895],
        [2.3, 49.9],
      ],
    ]);
    const publish = vi
      .spyOn(apiClient, "publishRoute")
      .mockResolvedValue(ROUTE_ID);
    const library = listenToLibrary();
    try {
      renderMenu("course-1", { state: "available" });
      openMenu();
      fireEvent.click(menuButton("Publier dans la bibliothèque"));

      const dialog = await screen.findByRole("dialog");
      expect(
        await within(dialog).findByRole("img", {
          name: /aperçu du parcours publié/i,
        }),
      ).toBeInTheDocument();
      // Carte du compte inconnue : le rayon par défaut, 200 m, est présélectionné.
      expect(preview).toHaveBeenCalledWith("course-1", 200, expect.anything());
      fireEvent.change(within(dialog).getByLabelText("Nom du parcours"), {
        target: { value: "Boucle de la Hotoie" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Publier le parcours" }),
      );

      expect(
        await screen.findByText("Parcours publié dans la bibliothèque."),
      ).toBeInTheDocument();
      expect(publish).toHaveBeenCalledWith(
        "course-1",
        "Boucle de la Hotoie",
        200,
      );
      expect(library.changed).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Voir le parcours" }));
      expect(
        await screen.findByRole("heading", { name: `Fiche ${ROUTE_ID}` }),
      ).toBeInTheDocument();
    } finally {
      library.stop();
    }
  });

  it("ouvre le parcours publié et le retire après confirmation", async () => {
    vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
      state: "ready",
    });
    const remove = vi
      .spyOn(apiClient, "removeLibraryRoute")
      .mockResolvedValue(undefined);
    const library = listenToLibrary();
    try {
      renderMenu("course-1", {
        state: "published",
        routeId: ROUTE_ID,
        name: "Boucle de la Hotoie",
        shown: true,
      });
      openMenu();
      expect(
        screen.queryByRole("button", { name: "Publier dans la bibliothèque" }),
      ).not.toBeInTheDocument();
      fireEvent.click(menuButton("Retirer de la bibliothèque"));

      const confirm = screen.getByRole("alertdialog", {
        name: "Retirer ce parcours de la bibliothèque ?",
      });
      fireEvent.click(within(confirm).getByRole("button", { name: "Retirer" }));
      expect(
        await screen.findByText("Parcours retiré de la bibliothèque."),
      ).toBeInTheDocument();
      expect(remove).toHaveBeenCalledWith(ROUTE_ID);
      expect(library.changed).toHaveBeenCalledOnce();

      openMenu();
      fireEvent.click(menuButton("Voir le parcours publié"));
      expect(
        await screen.findByRole("heading", { name: `Fiche ${ROUTE_ID}` }),
      ).toBeInTheDocument();
    } finally {
      library.stop();
    }
  });

  it("explique un parcours publié dont il reste trop peu de tracé visible", () => {
    vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
      state: "ready",
    });
    renderMenu("course-1", {
      state: "published",
      routeId: ROUTE_ID,
      name: "Boucle de la Hotoie",
      shown: false,
    });
    openMenu();

    expect(menuButton(/trop peu de tracé visible/)).toBeDisabled();
    expect(menuButton("Retirer de la bibliothèque")).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Voir le parcours publié" }),
    ).not.toBeInTheDocument();
  });

  it("garde le retrait possible quand le réseau manque", async () => {
    vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({
      state: "ready",
    });
    vi.spyOn(apiClient, "removeLibraryRoute").mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    renderMenu("course-1", {
      state: "published",
      routeId: ROUTE_ID,
      name: "Boucle de la Hotoie",
      shown: true,
    });
    openMenu();
    fireEvent.click(menuButton("Retirer de la bibliothèque"));
    fireEvent.click(screen.getByRole("button", { name: "Retirer" }));

    expect(
      await screen.findByText(/Impossible de retirer le parcours/),
    ).toBeInTheDocument();
    openMenu();
    expect(menuButton("Retirer de la bibliothèque")).toBeEnabled();
  });
});
