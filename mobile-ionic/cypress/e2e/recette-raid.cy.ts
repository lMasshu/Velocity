const API = `${Cypress.expose("apiUrl")}/api`;
const raidName = "Raid de recette";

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

describe("Recette raid — deux comptes et des PV partagés", () => {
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
              if (!raid) throw new Error("Raid de recette absent de la base");
              return raid;
            });
        const batch = () => ({
          recordingId: crypto.randomUUID(),
          sequence: 0,
          sport: "run",
          samples: [49.8941, 49.8944].map((latitude, sample) => ({
            latitude,
            longitude: 2.2958,
            recordedAt: new Date(
              Date.now() - (2 - sample) * 10000,
            ).toISOString(),
            accuracyM: 5,
            period: 0,
          })),
        });
        const firstBatch = batch();
        const send = (headers: typeof first, body: typeof firstBatch) =>
          cy.request({
            method: "POST",
            url: `${API}/raids/batches`,
            headers,
            body,
          });
        const managesWorker = Cypress.expose("manageRaidWorker");
        const waitForConfirmation = (
          batchId: string,
          attempts = 40,
        ): Cypress.Chainable<unknown> =>
          cy
            .request({
              url: `${API}/raids/batches/${batchId}`,
              headers: second,
            })
            .then(({ body }) => {
              if (attempts > 1 && body.status === "pending") {
                cy.wait(250);
                return waitForConfirmation(batchId, attempts - 1);
              }
              expect(body.status).to.equal("confirmed");
              return body;
            });

        getRaid(first).then(({ currentHealth: before }) => {
          if (managesWorker) cy.task("startRaidWorker");
          send(first, firstBatch);
          if (managesWorker) {
            cy.task("stopRaidWorker");
            cy.request({
              method: "POST",
              url: `${API}/raids/batches/async`,
              headers: second,
              body: batch(),
            }).then(({ status, body }) => {
              expect(status).to.equal(202);
              expect(body.status).to.equal("pending");
              cy.task("startRaidWorker");
              return waitForConfirmation(body.batchId);
            });
          } else {
            send(second, batch());
          }
          getRaid(first).then(({ currentHealth, personalDamage }) => {
            expect(currentHealth).to.be.lessThan(before);
            expect(personalDamage).to.be.greaterThan(0);
            send(first, firstBatch);
            getRaid(first).its("currentHealth").should("eq", currentHealth);
            getRaid(second).then((raid) => {
              expect(raid.currentHealth).to.eq(currentHealth);
              expect(raid.personalDamage).to.be.greaterThan(0);
            });
            for (const headers of [first, second]) {
              cy.visit("/defis", {
                onBeforeLoad(win) {
                  win.localStorage.setItem(
                    "stride_session_token",
                    headers.Authorization.slice(7),
                  );
                },
              });
              cy.contains("h3", raidName).should("be.visible");
              cy.contains(/Ta contribution : [1-9]\d* dégâts confirmés/).should(
                "be.visible",
              );
              cy.get(".sq-raid-boss-hp-details > span:first-child")
                .should("be.visible")
                .should(($hp) => {
                  expect($hp.text().replace(/\s/g, "")).to.equal(
                    `${currentHealth}PV`,
                  );
                });
            }
          });
        });
      });
    });
  });
});
