import { bicycleOutline, compassOutline } from "ionicons/icons";
import { describe, expect, it } from "vitest";
import {
  PRACTICED_SPORTS,
  practicedSportDisplay,
  practicedSportLabel,
} from "./practicedSports";

describe("sports pratiqués", () => {
  it("donne le libellé et l'icône d'un sport connu", () => {
    expect(practicedSportDisplay("mtb")).toEqual({
      label: "VTT",
      icon: bicycleOutline,
    });
    expect(practicedSportDisplay("orienteering")).toEqual({
      label: "Course d'orientation",
      icon: compassOutline,
    });
  });

  it("associe une icône à chaque sport de la liste", () => {
    for (const { id } of PRACTICED_SPORTS) {
      expect(practicedSportDisplay(id)?.icon, id).toEqual(expect.any(String));
    }
  });

  it("ignore un sport absent ou inconnu", () => {
    expect(practicedSportDisplay(null)).toBeNull();
    expect(practicedSportDisplay(undefined)).toBeNull();
    expect(practicedSportDisplay("curling")).toBeNull();
    expect(practicedSportLabel("curling")).toBeNull();
  });
});
