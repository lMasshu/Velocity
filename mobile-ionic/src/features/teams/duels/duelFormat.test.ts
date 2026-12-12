import { describe, expect, it } from "vitest";
import { localIso } from "../teamTestData";
import {
  DUEL_COMPETITION_DURATION,
  DUEL_SYNC_DURATION,
  duelCardMoment,
  duelPersonalNote,
  duelResultLabel,
  duelSummary,
  duelTimeline,
  duelCardAction,
  formatConfirmations,
  formatDuelFormat,
  formatDuelMoment,
  formatDuelRemaining,
  formatDuelScores,
  formatSelectionCount,
  nextDuelDeadline,
  projectedDuelSchedule,
  startsOnMyConfirmation,
} from "./duelFormat";
import {
  activeDuel,
  cancelledDuel,
  closedDuel,
  DAY_MS,
  declinedDuel,
  HOUR_MS,
  MINUTE_MS,
  MY_TEAM_ID,
  MY_TEAM_NAME,
  preparingDuel,
  proposedDuel,
  RIVAL_TEAM_ID,
  RIVAL_TEAM_NAME,
  syncingDuel,
} from "./duelTestData";

const NBSP = String.fromCharCode(0xa0);

/** Texte comparé sans distinguer les espaces insécables des espaces simples. */
function plain(text: string | null): string | null {
  return text === null ? null : text.replace(/\s/g, " ");
}

describe("textes des duels", () => {
  it("garde chaque nombre collé à son unité", () => {
    expect(DUEL_COMPETITION_DURATION).toBe(`7${NBSP}jours`);
    expect(DUEL_SYNC_DURATION).toBe(`24${NBSP}h`);
    expect(formatDuelFormat(2)).toBe(`2${NBSP}contre${NBSP}2`);
  });

  it("accorde les compteurs de sélection et de confirmation", () => {
    expect(plain(formatConfirmations(0, 1))).toBe("0/1 confirmé");
    expect(plain(formatConfirmations(1, 2))).toBe("1/2 confirmé");
    expect(plain(formatConfirmations(2, 2))).toBe("2/2 confirmés");
    expect(plain(formatSelectionCount(1, 3))).toBe("1 joueur sur 3");
    expect(plain(formatSelectionCount(3, 3))).toBe("3 joueurs sur 3");
  });

  it("écrit le temps restant en notation compacte, à la minute inférieure", () => {
    expect(formatDuelRemaining(59_000)).toBe("moins d’une minute");
    expect(formatDuelRemaining(-5_000)).toBe("moins d’une minute");
    expect(formatDuelRemaining(MINUTE_MS)).toBe("1m");
    expect(formatDuelRemaining(12 * MINUTE_MS + 59_000)).toBe("12m");
    expect(formatDuelRemaining(HOUR_MS)).toBe("1h:00m");
    expect(formatDuelRemaining(2 * HOUR_MS + 5 * MINUTE_MS)).toBe("2h:05m");
    expect(formatDuelRemaining(DAY_MS + 30 * MINUTE_MS)).toBe("1j:00h:30m");
    expect(formatDuelRemaining(3 * DAY_MS + 4 * HOUR_MS + 59 * MINUTE_MS)).toBe(
      "3j:04h:59m",
    );
  });

  it("affiche les dates en heure locale, avec l'année si elle diffère", () => {
    const now = new Date(2026, 11, 6, 12).getTime();

    expect(plain(formatDuelMoment(localIso(2026, 11, 7, 18, 30), now))).toBe(
      "lundi 7 décembre à 18:30",
    );
    expect(
      plain(formatDuelMoment(new Date(2026, 11, 7, 18, 30).getTime(), now)),
    ).toBe("lundi 7 décembre à 18:30");
    expect(plain(formatDuelMoment(localIso(2025, 11, 7, 1), now))).toBe(
      "dimanche 7 décembre 2025 à 01:00",
    );
    expect(formatDuelMoment("pas une date", now)).toBe("date inconnue");
  });

  it("affiche les totaux en mètres quand l'arrondi cacherait l'écart", () => {
    expect(formatDuelScores(23_750, 19_100)).toEqual({
      mine: "23,8 km",
      theirs: "19,1 km",
    });
    expect(formatDuelScores(5_000, 5_000)).toEqual({
      mine: "5,0 km",
      theirs: "5,0 km",
    });

    const close = formatDuelScores(12_345, 12_301);
    expect(plain(close.mine)).toBe("12 345 m");
    expect(plain(close.theirs)).toBe("12 301 m");

    expect(formatDuelScores(null, null)).toEqual({ mine: "–", theirs: "–" });
  });

  it("donne le même résultat aux deux équipes, ou l'égalité", () => {
    const seenByRival = closedDuel({
      myTeam: { id: RIVAL_TEAM_ID, name: RIVAL_TEAM_NAME, side: "challenged" },
      opponent: { id: MY_TEAM_ID, name: MY_TEAM_NAME },
      winnerTeamId: MY_TEAM_ID,
    });

    expect(duelResultLabel(closedDuel())).toBe("Équipe gagnante : Les Foulées");
    expect(duelResultLabel(seenByRival)).toBe("Équipe gagnante : Les Foulées");
    expect(duelResultLabel(closedDuel({ winnerTeamId: RIVAL_TEAM_ID }))).toBe(
      "Équipe gagnante : Club des Rapides",
    );
    expect(duelResultLabel(closedDuel({ winnerTeamId: null }))).toBe("Égalité");
    expect(duelResultLabel(activeDuel())).toBeNull();
  });

  it("donne la prochaine échéance qui change le statut", () => {
    const proposed = proposedDuel();
    const active = activeDuel();
    const syncing = syncingDuel();

    expect(nextDuelDeadline(proposed)).toBe(
      Date.parse(proposed.pendingUntil ?? ""),
    );
    expect(nextDuelDeadline(active)).toBe(
      Date.parse(active.competitionEndsAt ?? ""),
    );
    expect(nextDuelDeadline(syncing)).toBe(
      Date.parse(syncing.syncEndsAt ?? "") + MINUTE_MS,
    );
    expect(nextDuelDeadline(closedDuel())).toBeNull();
    expect(nextDuelDeadline(declinedDuel())).toBeNull();
  });

  it("prévoit 7 jours de compétition puis 24 h de synchronisation, à la milliseconde", () => {
    expect(projectedDuelSchedule(1_000)).toEqual({
      competitionEndsAt: 1_000 + 7 * DAY_MS,
      syncEndsAt: 1_000 + 8 * DAY_MS,
    });
  });

  it("reconnaît la dernière confirmation attendue", () => {
    const lastOne = {
      participantCount: 2,
      myTeam: { selectedCount: 2, confirmedCount: 1 },
      opponent: { confirmedCount: 2 },
      me: { selected: true },
    };

    expect(startsOnMyConfirmation(preparingDuel(lastOne))).toBe(true);
    expect(
      startsOnMyConfirmation(
        preparingDuel({ ...lastOne, opponent: { confirmedCount: 1 } }),
      ),
    ).toBe(false);
    expect(
      startsOnMyConfirmation(
        preparingDuel({ ...lastOne, myTeam: { confirmedCount: 0 } }),
      ),
    ).toBe(false);
    expect(
      startsOnMyConfirmation(
        preparingDuel({ ...lastOne, me: { selected: true, confirmed: true } }),
      ),
    ).toBe(false);
  });

  it("nomme le bouton de la carte d'après l'action attendue", () => {
    expect(
      duelCardAction(proposedDuel({ myTeam: { side: "challenged" } })),
    ).toBe("Répondre au duel");
    expect(
      duelCardAction(
        proposedDuel({
          myTeam: { side: "challenged" },
          me: { role: "member" },
        }),
      ),
    ).toBe("Voir le duel");
    expect(duelCardAction(proposedDuel())).toBe("Voir le duel");
    expect(
      duelCardAction(preparingDuel({ me: { role: "member", selected: true } })),
    ).toBe("Confirmer ma participation");
    expect(
      duelCardAction(preparingDuel({ myTeam: { selectedCount: 1 } })),
    ).toBe("Compléter la sélection");
    expect(
      duelCardAction(preparingDuel({ myTeam: { selectedCount: 2 } })),
    ).toBe("Voir le duel");
    expect(duelCardAction(activeDuel())).toBe("Voir le duel");
  });

  it("note la confirmation donnée, puis la contribution individuelle", () => {
    expect(
      duelPersonalNote(
        preparingDuel({ me: { selected: true, confirmed: true } }),
      ),
    ).toBe("Tu as confirmé ta participation.");
    expect(duelPersonalNote(activeDuel())).toBe(
      "Ta contribution individuelle : 12,0 km",
    );
    expect(
      duelPersonalNote(
        activeDuel({
          me: { selected: false, confirmed: false, contributionMeters: null },
        }),
      ),
    ).toBeNull();
  });

  it("résume le duel du point de vue du lecteur", () => {
    expect(duelSummary(proposedDuel())).toBe(
      "Ton équipe a défié l’équipe Club des Rapides : son capitaine doit accepter ou refuser le duel.",
    );
    expect(duelSummary(proposedDuel({ myTeam: { side: "challenged" } }))).toBe(
      "L’équipe Club des Rapides défie ton équipe : à toi d’accepter ou de refuser le duel.",
    );
    expect(
      duelSummary(
        proposedDuel({
          myTeam: { side: "challenged" },
          me: { role: "member" },
        }),
      ),
    ).toBe(
      "L’équipe Club des Rapides défie ton équipe : ton capitaine doit accepter ou refuser le duel.",
    );
    expect(plain(duelSummary(preparingDuel()))).toBe(
      "Chaque capitaine sélectionne ses participants, puis chacun confirme lui-même sa participation. Le duel commence quand chaque équipe compte 2 participants confirmés.",
    );
    expect(duelSummary(activeDuel())).toBe(
      "Compétition en cours : chaque sortie de course d’un participant s’ajoute au total de son équipe.",
    );
    expect(duelSummary(declinedDuel({ myTeam: { side: "challenged" } }))).toBe(
      "Ton équipe a refusé ce duel.",
    );
    expect(duelSummary(declinedDuel())).toBe(
      "L’équipe Club des Rapides a refusé ce duel.",
    );
    expect(duelSummary(cancelledDuel())).toBe(
      "Ce duel a été annulé avant son départ.",
    );
  });

  it("détaille les dates clés et le temps restant", () => {
    const now = Date.now();
    const labels = (rows: { label: string }[]) => rows.map((row) => row.label);
    const active = duelTimeline(
      activeDuel({
        startsAt: new Date(now - 2 * DAY_MS - 30 * MINUTE_MS).toISOString(),
      }),
      now,
    );
    const syncing = duelTimeline(
      syncingDuel({
        startsAt: new Date(now - 7 * DAY_MS - 12 * HOUR_MS).toISOString(),
      }),
      now,
    );

    expect(labels(duelTimeline(proposedDuel(), now))).toEqual([
      "Proposé le",
      "Réponse attendue avant le",
    ]);
    expect(
      labels(duelTimeline(preparingDuel({ answeredAt: null }), now)),
    ).toEqual(["Proposé le", "Départ au plus tard le"]);
    expect(labels(duelTimeline(preparingDuel(), now))).toEqual([
      "Proposé le",
      "Accepté le",
      "Départ au plus tard le",
    ]);
    expect(labels(active)).toEqual([
      "Départ",
      "Fin de la compétition",
      "Temps restant",
      "Fin de la synchronisation",
    ]);
    expect(plain(active[2].value)).toMatch(/^4j:23h:\d{2}m$/);
    expect(labels(syncing)).toEqual([
      "Fin de la compétition",
      "Date limite de synchronisation",
    ]);
    expect(plain(syncing[1].value)).toMatch(/ \(dans 12h:00m\)$/);
    expect(labels(duelTimeline(closedDuel(), now))).toEqual([
      "Compétition",
      "Terminé le",
    ]);
    expect(labels(duelTimeline(declinedDuel(), now))).toEqual([
      "Proposé le",
      "Refusé le",
    ]);
    expect(labels(duelTimeline(cancelledDuel(), now))).toEqual([
      "Proposé le",
      "Annulé le",
    ]);
  });

  it("écrit l'échéance ou la date clé de chaque carte", () => {
    const now = Date.now();

    expect(duelCardMoment(proposedDuel(), now)).toMatchObject({
      label: "Réponse attendue avant le",
      remaining: expect.stringMatching(/^dans \d/),
    });
    expect(duelCardMoment(preparingDuel(), now)).toMatchObject({
      label: "Départ au plus tard le",
      remaining: expect.stringMatching(/^dans \d/),
    });
    expect(duelCardMoment(activeDuel(), now)).toMatchObject({
      label: "Fin de la compétition",
      value: expect.stringMatching(/^dans \d/),
      remaining: null,
    });
    expect(duelCardMoment(syncingDuel(), now)).toMatchObject({
      label: "Synchronisation jusqu’au",
      remaining: null,
    });
    expect(duelCardMoment(closedDuel(), now).label).toBe("Terminé le");
    expect(duelCardMoment(declinedDuel(), now).label).toBe("Refusé le");
    expect(duelCardMoment(cancelledDuel(), now).label).toBe("Annulé le");
  });
});
