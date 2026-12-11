import { describe, expect, it } from "vitest";
import { fitnessOutline, waterOutline } from "ionicons/icons";
import {
  formatDistanceKm,
  formatDuration,
  formatElevationMeters,
  formatPace,
  formatPaceOrSpeed,
  formatStartedAt,
  outingLabel,
  sportIcon,
  sportLabel,
} from "./friendActivityFormat";

// Dates construites en heure locale : les tests ne dépendent pas du fuseau de la machine.
const local = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min);
// Mercredi 18 novembre 2026, 15:00
const NOW = local(2026, 11, 18, 15);

describe("formatStartedAt", () => {
  it("aujourd'hui et hier avec l'heure", () => {
    expect(formatStartedAt(local(2026, 11, 18, 9, 5).toISOString(), NOW)).toBe(
      "Aujourd'hui · 09:05",
    );
    expect(
      formatStartedAt(local(2026, 11, 17, 23, 59).toISOString(), NOW),
    ).toBe("Hier · 23:59");
  });

  it("jour, date et heure au-delà", () => {
    expect(formatStartedAt(local(2026, 11, 16, 7, 30).toISOString(), NOW)).toBe(
      "lun. 16 nov. · 07:30",
    );
  });

  it("ajoute l'année si elle n'est pas l'année en cours", () => {
    expect(formatStartedAt(local(2025, 12, 31, 18).toISOString(), NOW)).toMatch(
      /^31 déc\. 2025 · 18:00$/,
    );
  });

  it("date invalide", () => {
    expect(formatStartedAt("pas une date", NOW)).toBe("Date inconnue");
  });
});

describe("formatPace", () => {
  it("écrit l'allure en minutes et secondes, arrondie à la seconde", () => {
    expect(formatPace(312)).toBe(`5'12"`);
    expect(formatPace(59.6)).toBe(`1'00"`);
    expect(formatPace(65)).toBe(`1'05"`);
  });
});

describe("formatPaceOrSpeed", () => {
  it("allure au kilomètre pour la course, la marche et la randonnée", () => {
    expect(formatPaceOrSpeed("run", 10_000, 3600)).toBe(`6'00"/km`);
    expect(formatPaceOrSpeed("walk", 5000, 3000)).toBe(`10'00"/km`);
    expect(formatPaceOrSpeed("hike", 3000, 1000)).toBe(`5'33"/km`);
  });

  it("vitesse avec une virgule décimale pour le vélo, le VTT et le ski de fond", () => {
    expect(formatPaceOrSpeed("bike", 60_000, 10_800)).toBe("20,0 km/h");
    expect(formatPaceOrSpeed("mtb", 15_000, 3600)).toBe("15,0 km/h");
    expect(formatPaceOrSpeed("cross-country-ski", 12_250, 3600)).toBe(
      "12,3 km/h",
    );
  });

  it("allure aux 100 m pour la natation", () => {
    expect(formatPaceOrSpeed("swim", 1000, 1250)).toBe(`2'05"/100 m`);
    expect(formatPaceOrSpeed("swim", 750, 1800)).toBe(`4'00"/100 m`);
  });

  it("arrondit l'allure à la seconde sans afficher 60 secondes", () => {
    // 359,6 s/km : 6'00", jamais 5'60".
    expect(formatPaceOrSpeed("run", 10_000, 3596)).toBe(`6'00"/km`);
  });

  it("tiret sans distance, sans durée ou avec une mesure invalide", () => {
    expect(formatPaceOrSpeed("run", 0, 600)).toBe("–");
    expect(formatPaceOrSpeed("bike", 1000, 0)).toBe("–");
    expect(formatPaceOrSpeed("swim", Number.NaN, 600)).toBe("–");
    expect(formatPaceOrSpeed("run", 1000, Number.POSITIVE_INFINITY)).toBe("–");
  });
});

describe("formatDistanceKm", () => {
  it("une décimale avec une virgule", () => {
    expect(formatDistanceKm(10_000)).toBe("10,0 km");
    expect(formatDistanceKm(10_240)).toBe("10,2 km");
  });

  it("arrondit au plus proche à partir des mètres, sans erreur de virgule flottante", () => {
    // 10,35 km vaut 10,3499… en binaire : l'arrondi se fait sur les centaines de mètres.
    expect(formatDistanceKm(10_350)).toBe("10,4 km");
    expect(formatDistanceKm(5250)).toBe("5,3 km");
  });

  it("zéro pour une distance négative ou invalide", () => {
    expect(formatDistanceKm(-5)).toBe("0,0 km");
    expect(formatDistanceKm(Number.NaN)).toBe("0,0 km");
  });
});

describe("formatElevationMeters", () => {
  it("dénivelé arrondi au mètre", () => {
    expect(formatElevationMeters(119.6)).toBe("120 m");
    expect(formatElevationMeters(0)).toBe("0 m");
  });

  it("sépare les milliers à la française", () => {
    expect(formatElevationMeters(1250)).toMatch(/^1\s250 m$/);
  });

  it("zéro pour une valeur négative ou invalide", () => {
    expect(formatElevationMeters(-3)).toBe("0 m");
    expect(formatElevationMeters(Number.NaN)).toBe("0 m");
  });
});

describe("libellés", () => {
  it("sport et durée", () => {
    expect(sportLabel("run")).toBe("Course à pied");
    expect(sportLabel("bike")).toBe("Vélo");
    expect(sportLabel("ski")).toBe("Sortie");
    expect(formatDuration(3600)).toBe("1 h 00");
  });

  it("nom de la sortie en milieu de phrase, sigles conservés", () => {
    expect(outingLabel("run")).toBe("Sortie de course à pied");
    expect(outingLabel("cross-country-ski")).toBe("Sortie de ski de fond");
    expect(outingLabel("mtb")).toBe("Sortie de VTT");
    expect(outingLabel("ski")).toBe("Sortie");
  });

  it("icône du sport, générique pour un type inconnu", () => {
    expect(sportIcon("swim")).toBe(waterOutline);
    expect(sportIcon("run")).toBe(fitnessOutline);
    expect(sportIcon("ski")).toBe(fitnessOutline);
  });
});
