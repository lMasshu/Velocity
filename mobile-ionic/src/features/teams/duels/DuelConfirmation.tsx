import { IonIcon } from "@ionic/react";
import { flagOutline, stopwatchOutline } from "ionicons/icons";
import { useId, useLayoutEffect, useRef } from "react";
import type { DuelDetailDto } from "../../../services/teamsDto";
import {
  DUEL_COMPETITION_DAYS,
  formatConfirmedParticipants,
  startsOnMyConfirmation,
} from "./duelFormat";

export interface DuelConfirmationProps {
  /** Duel en préparation dont je fais partie de la sélection, sans avoir encore confirmé. */
  duel: DuelDetailDto;
  now: number;
  /** Confirmation envoyée, en attente de la réponse de l'API. */
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Écran de confirmation individuelle, réduit à l'essentiel : qui compte sur moi, quand le
 * duel démarre et combien de temps il dure. Le focus y entre à l'ouverture.
 */
export default function DuelConfirmation({
  duel,
  pending,
  onConfirm,
  onCancel,
}: DuelConfirmationProps) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    sectionRef.current?.focus();
  }, []);

  if (duel.status !== "preparing") return null;

  const startsNow = startsOnMyConfirmation(duel);
  const competitionDays = `${DUEL_COMPETITION_DAYS}\u00a0j`;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-duel-confirm"
      aria-labelledby={titleId}
    >
      <header className="sq-duel-confirm-head">
        <h5 id={titleId} className="sq-duel-block-title">
          Confirmer ta participation
        </h5>
        <p className="sq-duel-lead">
          <strong>{duel.myTeam.name}</strong> compte sur toi pour le duel contre{" "}
          <strong>{duel.opponent.name}</strong>.
        </p>
      </header>

      <ol className="sq-duel-steps" aria-label="Déroulé du duel">
        <li className="sq-duel-step">
          <span className="sq-duel-step-icon" aria-hidden="true">
            <IonIcon icon={flagOutline} />
          </span>
          <div className="sq-duel-step-body">
            <p className="sq-duel-step-title">Départ</p>
            <p className="sq-duel-step-text">
              {startsNow
                ? "Le duel démarre dès ta confirmation : tu es le dernier attendu."
                : `Le duel démarre dès que chaque équipe a ${formatConfirmedParticipants(duel.participantCount)}.`}
            </p>
          </div>
        </li>
        <li className="sq-duel-step">
          <span className="sq-duel-step-icon" aria-hidden="true">
            <IonIcon icon={stopwatchOutline} />
          </span>
          <div className="sq-duel-step-body">
            <p className="sq-duel-step-title">
              {competitionDays} de compétition
            </p>
            <p className="sq-duel-step-text">
              Le duel dure {competitionDays} à partir du départ.
            </p>
          </div>
        </li>
      </ol>

      <div className="sq-team-actions">
        <button
          type="button"
          className="sq-button-primary sq-team-button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onConfirm();
          }}
        >
          {pending ? "Confirmation…" : "Je confirme ma participation"}
        </button>
        <button
          type="button"
          className="sq-button-secondary sq-team-button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onCancel();
          }}
        >
          Annuler
        </button>
      </div>
    </section>
  );
}
