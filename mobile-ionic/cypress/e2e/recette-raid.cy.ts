import { stubPosition } from "../support/stubPosition";

const API = `${Cypress.expose("apiUrl")}/api`;
const raidName = "Défi collectif de recette";
// Loin du tracé de recette-course.cy.ts : seuls les lots de ce spec touchent ce défi collectif.
const START = { lat: 48.8566, lng: 2.3522 };

function register() {
  const suffix = `${Date.now().toString(36)}${Cypress._.random(10000)}`;
  return cy
    .request("POST", `${API}/auth/register`, {
      email: `recette.${suffix}@cypress.local`,
      username: `recette_${suffix}`,
      password: "Recette-Raid-2026!",
    })
    .then(({ body }) => ({ Authorization: `Bearer ${body.token}` }));
}

describe("Recette des défis collectifs : deux comptes et une progression partagée", () => {
  it("affiche les contributions des deux comptes et ne recompte pas un lot rejoué", () => {
    cy.viewport(390, 844);
    register().then((first) => {
      register().then((second) => {
        const getRaid = (headers: typeof first) =>
          cy
            .request({ url: `${API}/raids?zones=0`, headers })
            .then(({ body }) => {
              const raid = body.find(
                (item: { name: string }) => item.name === raidName,
              );
              if (!raid) {
                throw new Error("Défi collectif de recette absent de la base");
              }
              return raid;
            });
        const batch = () => ({
          recordingId: crypto.randomUUID(),
          sequence: 0,
          sport: "run",
          samples: [START.lat, START.lat + 0.0003].map((latitude, sample) => ({
            latitude,
            longitude: START.lng,
            recordedAt: new Date(
              Date.now() - (2 - sample) * 10000,
            ).toISOString(),
            accuracyM: 5,
            period: 0,
          })),
        });
        const firstBatch = batch();
        // L'application enfile les lots puis attend la confirmation : le spec suit
        // le même chemin, insensible à une file déjà chargée par les autres specs.
        const enqueue = (headers: typeof first, body: typeof firstBatch) =>
          cy
            .request({
              method: "POST",
              url: `${API}/raids/batches/async`,
              headers,
              body,
            })
            .then(({ status, body: job }) => {
              expect(status).to.equal(202);
              return job.batchId as string;
            });
        const managesWorker = Cypress.expose("manageRaidWorker");
        const waitForConfirmation = (
          headers: typeof first,
          batchId: string,
          attempts = 120,
        ): Cypress.Chainable<unknown> =>
          cy
            .request({ url: `${API}/raids/batches/${batchId}`, headers })
            .then(({ body }) => {
              if (attempts > 1 && body.status === "pending") {
                cy.wait(250);
                return waitForConfirmation(headers, batchId, attempts - 1);
              }
              expect(body.status).to.equal("confirmed");
              return body;
            });

        // L'objectif commun (`maxHealth`) ne change pas pendant le test.
        getRaid(first).then(({ currentHealth: before, maxHealth }) => {
          if (managesWorker) cy.task("startRaidWorker");
          enqueue(first, firstBatch)
            .then((batchId) => waitForConfirmation(first, batchId))
            .then(() => {
              if (managesWorker) {
                cy.task("stopRaidWorker");
                return enqueue(second, batch()).then((batchId) => {
                  cy.task("startRaidWorker");
                  return waitForConfirmation(second, batchId);
                });
              }
              return enqueue(second, batch()).then((batchId) =>
                waitForConfirmation(second, batchId),
              );
            })
            .then(() => {
              getRaid(first).then(({ currentHealth, personalDamage }) => {
                expect(currentHealth).to.be.lessThan(before);
                expect(personalDamage).to.be.greaterThan(0);
                enqueue(first, firstBatch)
                  .then((batchId) => waitForConfirmation(first, batchId))
                  .then(() => {
                    getRaid(first)
                      .its("currentHealth")
                      .should("eq", currentHealth);
                    getRaid(second).then((raid) => {
                      expect(raid.currentHealth).to.eq(currentHealth);
                      expect(raid.personalDamage).to.be.greaterThan(0);
                    });
                    for (const headers of [first, second]) {
                      cy.visit("/defis", {
                        onBeforeLoad(win) {
                          stubPosition(win, START);
                          win.localStorage.setItem(
                            "stride_session_token",
                            headers.Authorization.slice(7),
                          );
                        },
                      });
                      cy.contains(".sq-raid-boss-title", raidName).should(
                        "be.visible",
                      );
                      // `\s` couvre les espaces insécables du nombre et de son unité.
                      cy.contains(
                        /Ta contribution : [1-9][\d\s]*\spoints?/,
                      ).should("be.visible");
                      // La barre se remplit avec les points atteints ensemble :
                      // l'objectif moins le reste à faire (`currentHealth`).
                      cy.contains(".sq-raid-boss-title", raidName)
                        .closest(".sq-raid-boss-card")
                        .find(".sq-raid-boss-hp-details > span:first-child")
                        .should("be.visible")
                        .should(($progress) => {
                          expect($progress.text().replace(/\s/g, "")).to.equal(
                            `${maxHealth - currentHealth}/${maxHealth}points`,
                          );
                        });
                    }
                  });
              });
            });
        });
      });
    });
  });
});
