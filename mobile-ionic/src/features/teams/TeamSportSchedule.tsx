import { IonIcon } from "@ionic/react";
import { swapHorizontalOutline } from "ionicons/icons";
import { useId, useRef, useState } from "react";
import type { SportType } from "../../services/activityStats";
import { apiClient } from "../../services/apiClient";
import { sportIcon } from "../../services/friendActivityFormat";
import { teamErrorCode, teamErrorMessage } from "./teamErrors";
import type { TeamSportScheduleDto } from "../../services/teamsDto";
import SportPicker from "../../components/SportPicker";
import { formatTeamMoment, teamSportLabel } from "./teamFormat";

export interface TeamSportScheduleProps {
  schedule: TeamSportScheduleDto;
  /** Seul le capitaine change le sport. */
  isCaptain: boolean;
  /** Nouveau programme renvoyé par l'API. */
  onScheduled: (schedule: TeamSportScheduleDto) => void;
  /** Équipe quittée ou rôle perdu entre-temps : l'écran la recharge. */
  onTeamChanged: (notice?: string) => void;
}

/** Phrase qui confirme le programme enregistré. */
function scheduleConfirmation(schedule: TeamSportScheduleDto): string {
  return schedule.next
    ? `${teamSportLabel(schedule.next.sport)} à partir du ${formatTeamMoment(schedule.next.startsAt)}.`
    : `Le sport reste ${teamSportLabel(schedule.current)}.`;
}

/**
 * Sport de la semaine de l'équipe et changement programmé. Le capitaine choisit le sport des
 * semaines suivantes : il prend effet le lundi suivant (00:00 UTC), affiché en heure locale.
 */
export default function TeamSportSchedule({
  schedule,
  isCaptain,
  onScheduled,
  onTeamChanged,
}: TeamSportScheduleProps) {
  const editorId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const planned = schedule.next?.sport ?? schedule.current;
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<SportType>(planned);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const unchanged = choice === planned;

  const toggleEditor = () => {
    setChoice(planned);
    setMessage(null);
    setEditing((open) => !open);
  };

  const submit = async () => {
    if (pending || unchanged) return;

    setPending(true);
    setMessage(null);
    try {
      const saved = await apiClient.scheduleTeamSport(choice);
      onScheduled(saved);
      setEditing(false);
      setMessage({ text: scheduleConfirmation(saved), error: false });
      // Le bouton de validation disparaît avec l'éditeur : le focus revient au bouton qui l'ouvre.
      toggle.current?.focus();
    } catch (error) {
      const text = teamErrorMessage(
        error,
        "Impossible de changer le sport. Réessaie.",
      );
      const code = teamErrorCode(error);
      if (code === "NO_TEAM" || code === "NOT_CAPTAIN") {
        onTeamChanged(text);
        return;
      }
      setMessage({ text, error: true });
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="sq-team-sport-block">
      <div className="sq-team-sport">
        <IonIcon
          icon={sportIcon(schedule.current)}
          className="sq-team-sport-icon"
          aria-hidden="true"
        />
        <div className="sq-team-sport-text">
          <p className="sq-team-sport-current">
            <span className="sq-team-sport-label">Sport de la semaine</span>
            <span className="sq-visually-hidden"> : </span>
            <span className="sq-team-sport-value">
              {teamSportLabel(schedule.current)}
            </span>
          </p>
          {schedule.next && (
            <p className="sq-team-sport-next">
              Prochain sport : {teamSportLabel(schedule.next.sport)}, à partir
              du {formatTeamMoment(schedule.next.startsAt)}
            </p>
          )}
        </div>
      </div>

      {isCaptain && (
        <>
          <button
            ref={toggle}
            type="button"
            className="sq-button-secondary sq-team-button"
            aria-expanded={editing}
            aria-controls={editorId}
            onClick={toggleEditor}
          >
            <IonIcon icon={swapHorizontalOutline} aria-hidden="true" />
            Changer le sport
          </button>

          {editing && (
            <div id={editorId} className="sq-team-sport-editor">
              <SportPicker
                value={choice}
                onChange={setChoice}
                label="Sport à partir de lundi prochain"
              />
              <p className="sq-team-hint">
                Le changement prend effet lundi prochain, pour toute l’équipe.
                {schedule.next &&
                  ` Choisir ${teamSportLabel(schedule.current)} annule le changement programmé.`}
              </p>
              <button
                type="button"
                className="sq-button-primary sq-team-button"
                aria-disabled={pending || unchanged}
                onClick={() => void submit()}
              >
                {pending ? "Enregistrement…" : "Valider ce sport"}
              </button>
            </div>
          )}
        </>
      )}

      {message && (
        <p
          className={
            message.error ? "sq-team-error" : "sq-team-status is-success"
          }
          role={message.error ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
