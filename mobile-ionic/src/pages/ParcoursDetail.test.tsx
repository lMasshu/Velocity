import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { expect, it } from "vitest";
import ParcoursDetail from "./ParcoursDetail";

it("resolves the actual selected route on a direct link", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={["/parcours/r2"]}
    >
      <Routes>
        <Route path="/parcours/:routeId" element={<ParcoursDetail />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    screen.getByRole("heading", { name: "Le long des quais" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/Aperçu de démonstration/)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Démarrer" }),
  ).not.toBeInTheDocument();
});
it("offers recovery for an unknown route", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={["/parcours/absent"]}
    >
      <Routes>
        <Route path="/parcours/:routeId" element={<ParcoursDetail />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText("Parcours introuvable")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Retour aux parcours" }),
  ).toHaveAttribute("href", "/parcours");
});
