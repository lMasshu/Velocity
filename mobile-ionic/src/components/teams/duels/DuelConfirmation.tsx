import { IonIcon } from "@ionic/react";
import { eyeOutline, timeOutline } from "ionicons/icons";
import { useId, useLayoutEffect, useRef } from "react";
import type { DuelDetailDto } from "../../../services/teamsDto";
import { teamSportNoun } from "../teamFormat";
import {
  DUEL_COMPETITION_DURATION,
  DUEL_SYNC_DURATION,
  formatConfirmedParticipants,
  formatDuelMoment,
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

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-duel-confirm"
      aria-labelledby={titleId}
    >
      <h4 id={titleId} className="sq-duel-block-title">
        Confirmer ta participation
      </h4>
      <p className="sq-duel-text">
        Ton équipe {duel.myTeam.name} affronte l’équipe {duel.opponent.name} en{" "}
        {sport}. Tu fais partie de la sélection, mais elle ne suffit pas : c’est
        à toi de confirmer.
      </p>

      <ul className="sq-duel-confirm-points" role="list">
        <li>
          <IonIcon icon={timeOutline} aria-hidden="true" />
          <span>
            <strong>{DUEL_COMPETITION_DURATION} de compétition</strong> : seules
            tes sorties de {sport} commencées pendant ces{" "}
            {DUEL_COMPETITION_DURATION} comptent.
          </span>
        </li>
        <li>
          <IonIcon icon={timeOutline} aria-hidden="true" />
          <span>
            <strong>Puis {DUEL_SYNC_DURATION} de synchronisation</strong> : une
            sortie faite hors ligne pendant la compétition compte encore si elle
            est envoyée avant la fin.
          </span>
        </li>
      </ul>

      {startsNow ? (
        <p className="sq-duel-text">
          Tu es le dernier participant attendu : le duel commencera dès ta
          confirmation. Compétition jusqu’au {competitionEnd}, synchronisation
          jusqu’au {syncEnd} (heure locale).
        </p>
      ) : (
        <>
          <p className="sq-duel-text">
            Le duel commencera quand chaque équipe comptera{" "}
            {formatConfirmedParticipants(duel.participantCount)}, au plus tard
            le {formatDuelMoment(duel.pendingUntil, now)} : sinon, il sera
            annulé.
          </p>
          <p className="sq-duel-text">
            S’il commençait maintenant : compétition jusqu’au {competitionEnd},
            synchronisation jusqu’au {syncEnd} (heure locale).
          </p>
        </>
      )}

      <div className="sq-duel-privacy">
        <IonIcon icon={eyeOutline} aria-hidden="true" />
        <div>
          <p>
            Ta distance alimentera le total de ton équipe, visible par l’équipe
            adverse. Ni tes sorties ni leur tracé ne lui sont montrés.
          </p>
          {soloDuel && (
            <p className="sq-duel-warning">
              En un contre un, ce total est ta distance : l’équipe{" "}
              {duel.opponent.name} verra donc exactement la distance de tes
              sorties de {sport}.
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
