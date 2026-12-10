import { IonIcon } from "@ionic/react";
import {
  eyeOutline,
  flagOutline,
  stopwatchOutline,
  syncOutline,
} from "ionicons/icons";
import { useId, useLayoutEffect, useRef } from "react";
import type { DuelDetailDto } from "../../../services/teamsDto";
import { teamSportNoun } from "../teamFormat";
import {
  DUEL_COMPETITION_DAYS,
  DUEL_SYNC_DURATION,
  formatConfirmedParticipants,
  formatDuelMoment,
  formatDuelRemaining,
  projectedDuelSchedule,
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
 * Écran de confirmation individuelle : avant de m'engager, j'apprends la durée du duel
 * (7 jours de compétition, puis 24 h de synchronisation), ses dates en heure locale, et que
 * ma distance alimentera un total visible par l'équipe adverse, qui est exactement ma
 * distance en un contre un. Le focus y entre à l'ouverture.
 */
export default function DuelConfirmation({
  duel,
  now,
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
  const schedule = projectedDuelSchedule(now);
  const competitionEnd = formatDuelMoment(schedule.competitionEndsAt, now);
  const syncEnd = formatDuelMoment(schedule.syncEndsAt, now);
  const sport = teamSportNoun(duel.sport);
  const soloDuel = duel.participantCount === 1;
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
          {duel.myTeam.name} contre {duel.opponent.name}, en {sport}. Tu fais
          partie de la sélection : confirme pour participer.
        </p>
      </header>

      <ol className="sq-duel-steps" aria-label="Déroulé du duel">
        <li className="sq-duel-step">
          <span className="sq-duel-step-icon" aria-hidden="true">
            <IonIcon icon={flagOutline} />
          </span>
          <div className="sq-duel-step-body">
            <p className="sq-duel-step-title">Départ</p>
            {startsNow ? (
              <p className="sq-duel-step-text">
                Le duel démarre dès ta confirmation : tu es le dernier attendu.
              </p>
            ) : (
              <>
                <p className="sq-duel-step-text">
                  Le duel démarre dès que chaque équipe a{" "}
                  {formatConfirmedParticipants(duel.participantCount)}.
                </p>
                <p className="sq-duel-step-date">
                  Sinon, il est annulé dans{" "}
                  {formatDuelRemaining(Date.parse(duel.pendingUntil) - now)} (
                  {formatDuelMoment(duel.pendingUntil, now)}).
                </p>
              </>
            )}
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
              Le duel dure {competitionDays} à partir du départ. Seules tes
              sorties de {sport} faites pendant ces {competitionDays} comptent.
            </p>
            <p className="sq-duel-step-date">
              Fin le {competitionEnd}
              {startsNow ? "." : " s’il démarre maintenant."}
            </p>
          </div>
        </li>
        <li className="sq-duel-step">
          <span className="sq-duel-step-icon" aria-hidden="true">
            <IonIcon icon={syncOutline} />
          </span>
          <div className="sq-duel-step-body">
            <p className="sq-duel-step-title">
              {DUEL_SYNC_DURATION} de synchronisation
            </p>
            <p className="sq-duel-step-text">
              Ensuite, tu as {DUEL_SYNC_DURATION} pour envoyer les sorties
              faites hors ligne pendant la compétition.
            </p>
            <p className="sq-duel-step-date">Fin le {syncEnd}.</p>
          </div>
        </li>
      </ol>
      <p className="sq-team-hint">Dates en heure locale.</p>

      <div className="sq-duel-privacy">
        <IonIcon icon={eyeOutline} aria-hidden="true" />
        <div>
          <p className="sq-duel-privacy-title">Ce que l’adversaire voit</p>
          <p>
            Le total de distance de ton équipe, pas tes sorties ni tes tracés.
          </p>
          {soloDuel && (
            <p className="sq-duel-warning">
              En un contre un, ce total est ta distance exacte.
            </p>
          )}
        </div>
      </div>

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
