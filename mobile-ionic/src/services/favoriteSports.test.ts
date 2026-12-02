import { describe, expect, it } from "vitest";
import { countBySport, favoriteSports } from "./favoriteSports";

describe("Vos favoris", () => {
  it("met le sport pratiqué en premier, puis les plus fréquents, 3 au maximum", () => {
    expect(
      favoriteSports("trail", { run: 12, walk: 3, bike: 5, trail: 2 }),
    ).toEqual(["trail", "run", "bike"]);
  });

  it("ne garde que le sport pratiqué sans historique", () => {
    expect(favoriteSports("mtb", {})).toEqual(["mtb"]);
  });

  it("un sport enchaîné donne ses disciplines enregistrables, puis le 3e plus fréquent", () => {
    // Triathlon : vélo et course ; la natation reste à la montre.
    expect(favoriteSports("triathlon", {})).toEqual(["bike", "run"]);
    expect(
      favoriteSports("triathlon", { run: 8, bike: 6, walk: 4, hike: 1 }),
    ).toEqual(["bike", "run", "walk"]);
    expect(favoriteSports("duathlon", {})).toEqual(["run", "bike"]);
    expect(favoriteSports("biathlon", {})).toEqual(["cross-country-ski"]);
  });

  it("ramène les variantes au sport enregistrable", () => {
    expect(favoriteSports("ultra-trail", {})).toEqual(["trail"]);
    expect(favoriteSports("nordic-walking", {})).toEqual(["walk"]);
    expect(favoriteSports("orienteering", {})).toEqual(["run"]);
  });

  it("sans sport pratiqué, propose les plus fréquents ; rien sans historique", () => {
    expect(favoriteSports(null, { walk: 2, run: 5 })).toEqual(["run", "walk"]);
    expect(favoriteSports(null, {})).toEqual([]);
    // Natation : enregistrée par la montre seulement, jamais proposée ici.
    expect(favoriteSports("swim", { swim: 10, run: 1 })).toEqual(["run"]);
  });

  it("départage les égalités dans l'ordre de la liste des sports", () => {
    expect(favoriteSports(null, { hike: 3, bike: 3, run: 3, walk: 3 })).toEqual(
      ["run", "bike", "walk"],
    );
  });

  it("compte les sorties par sport", () => {
    expect(
      countBySport([
        { activityType: "run" },
        { activityType: "bike" },
        { activityType: "run" },
      ]),
    ).toEqual({ run: 2, bike: 1 });
  });
});
