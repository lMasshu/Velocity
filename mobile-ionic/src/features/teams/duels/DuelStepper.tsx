import { IonIcon } from "@ionic/react";
import { checkmark, close } from "ionicons/icons";
import type { DuelDto } from "../../../services/teamsDto";
import { duelTimeline } from "./duelFormat";
import { duelSteps, type DuelStepState } from "./duelSteps";

const STATE_TEXT: Record<DuelStepState, string> = {
  done: "étape franchie",
  current: "étape en cours",
  upcoming: "étape à venir",
  stopped: "duel arrêté",
};

/** Avancement du duel en frise verticale : chaque étape porte ses dates clés. */
export default function DuelStepper({
  duel,
  now,
}: {
  duel: DuelDto;
  now: number;
}) {
  const all = duelSteps(duel);
  // Duel refusé ou annulé : les étapes suivantes n'auront jamais lieu, on ne les montre pas.
  const stop = all.findIndex((step) => step.state === "stopped");
  const steps = stop === -1 ? all : all.slice(0, stop + 1);
  const rows = duelTimeline(duel, now);
  return (
    <ol className="sq-duel-stepper" aria-label="Étapes du duel">
      {steps.map((step, index) => {
        const stepRows = rows.filter((row) => row.step === index);
        return (
          <li
            key={step.label}
            className={`sq-duel-step is-${step.state}`}
            aria-current={step.state === "current" ? "step" : undefined}
          >
            <span className="sq-duel-step-dot" aria-hidden="true">
              {step.state === "done" && <IonIcon icon={checkmark} />}
              {step.state === "stopped" && <IonIcon icon={close} />}
            </span>
            <div className="sq-duel-step-text">
              <span className="sq-duel-step-label">
                {step.label}
                <span className="sq-duel-step-sr">
                  , {STATE_TEXT[step.state]}
                </span>
              </span>
              {stepRows.length > 0 && (
                <dl className="sq-duel-timeline">
                  {stepRows.map((row) => {
                    // « date (dans 2j:…) » : le délai passe à droite de la date, sans parenthèses.
                    const split = row.value.match(/^(.*) \((dans .+)\)$/);
                    return (
                      <div key={row.label} className="sq-duel-timeline-row">
                        <dt
                          className={row.quiet ? "sq-duel-step-sr" : undefined}
                        >
                          {row.label}
                        </dt>
                        <dd>
                          {split ? (
                            <>
                              {split[1]}{" "}
                              <span className="sq-duel-timeline-rel">
                                {split[2]}
                              </span>
                            </>
                          ) : (
                            row.value
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
