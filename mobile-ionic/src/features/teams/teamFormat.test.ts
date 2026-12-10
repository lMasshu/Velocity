import { describe, expect, it } from "vitest";
import {
  formatMemberCount,
  formatOutingCount,
  formatTeamLevel,
  formatTeamMoment,
  formatTeamWeek,
  teammateProfilePath,
  teamRoleLabel,
  teamSportLabel,
  teamSportNoun,
  weeklyMetricLabel,
} from "./teamFormat";
import { localIso, TEAM_WEEK } from "./teamTestData";

/** Texte comparé sans distinguer les espaces insécables des espaces ordinaires. */
function plain(text: string): string {
  return text.replace(/\s/g, " ");
}

describe("textes de l'onglet Équipes", () => {
  it("nomme le sport comme au choix du sport, en minuscule dans une phrase", () => {
    expect(teamSportLabel("run")).toBe("Course");
    expect(teamSportNoun("run")).toBe("course");
    expect(teamSportNoun("cross-country-ski")).toBe("ski de fond");
    expect(teamSportNoun("mtb")).toBe("VTT");
  });

  it("explique la métrique du classement hebdomadaire", () => {
    expect(weeklyMetricLabel("run")).toBe(
      "Distance des sorties de course de cette semaine",
    );
    expect(weeklyMetricLabel("bike")).toBe(
      "Distance des sorties de vélo de cette semaine",
    );
  });

  it("nomme les rôles", () => {
    expect(teamRoleLabel("captain")).toBe("Capitaine");
    expect(teamRoleLabel("member")).toBe("Membre");
  });

  it("accorde les compteurs, au singulier pour 0 et 1", () => {
    expect(plain(formatMemberCount(0))).toBe("0 membre");
    expect(plain(formatMemberCount(1))).toBe("1 membre");
    expect(plain(formatMemberCount(7))).toBe("7 membres");
    expect(plain(formatOutingCount(1))).toBe("1 sortie");
    expect(plain(formatOutingCount(3))).toBe("3 sorties");
    expect(plain(formatOutingCount(1234))).toBe("1 234 sorties");
    expect(plain(formatTeamLevel(12))).toBe("Niveau 12");
  });

  it("ne coupe jamais la ligne entre un nombre et son nom", () => {
    const noBreakSpace = 0xa0;
    expect(formatMemberCount(7).charCodeAt(1)).toBe(noBreakSpace);
    expect(formatOutingCount(3).charCodeAt(1)).toBe(noBreakSpace);
    expect(formatTeamLevel(8).charCodeAt(6)).toBe(noBreakSpace);
  });

  it("affiche les instants en heure locale", () => {
    expect(plain(formatTeamMoment(localIso(2026, 11, 7, 1)))).toBe(
      "lundi 7 décembre à 01:00",
    );
    expect(formatTeamMoment("pas une date")).toBe("date inconnue");
  });

  it("affiche la semaine du classement, du lundi au lundi suivant", () => {
    expect(plain(formatTeamWeek(TEAM_WEEK))).toBe(
      "Du lundi 30 novembre à 01:00 au lundi 7 décembre à 01:00",
    );
  });

  it("ouvre le profil d'un coéquipier avec un retour vers les équipes", () => {
    expect(teammateProfilePath("lea")).toBe("/amis/lea?retour=equipe");
    expect(teammateProfilePath("a/b c")).toBe("/amis/a%2Fb%20c?retour=equipe");
  });
});
