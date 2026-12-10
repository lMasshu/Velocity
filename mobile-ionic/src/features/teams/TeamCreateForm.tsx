import { addCircleOutline } from "ionicons/icons";
import { useId, useRef, useState, type FormEvent } from "react";
import type { SportType } from "../../services/activityStats";
import { apiClient } from "../../services/apiClient";
import { teamErrorCode, teamErrorMessage } from "./teamErrors";
import {
  normalizeTeamName,
  TEAM_NAME_MAX_LENGTH,
  TEAM_NAME_MIN_LENGTH,
  type MyTeamDto,
} from "../../services/teamsDto";
import { readLastSport } from "../../services/workoutSport";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import SportPicker from "../../components/SportPicker";

export interface TeamCreateFormProps {
  /** Équipe créée : j'en suis le capitaine. */
  onCreated: (team: MyTeamDto) => void;
  /** J'ai déjà une équipe (rejointe sur un autre appareil) : l'écran la recharge. */
  onAlreadyInTeam: (message: string) => void;
}

const NAME_RULE = `Le nom doit contenir de ${TEAM_NAME_MIN_LENGTH} à ${TEAM_NAME_MAX_LENGTH} caractères.`;

/**
 * Création d'une équipe par un joueur qui n'en a pas. Le sport est prérempli avec le dernier
 * sport choisi sur l'appareil pour une sortie (course sinon) et compte dès cette semaine.
 */
export default function TeamCreateForm({
  onCreated,
  onAlreadyInTeam,
}: TeamCreateFormProps) {
  const titleId = useId();
  const nameId = useId();
  const hintId = useId();
  const errorId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [sport, setSport] = useState<SportType>(readLastSport);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{
    text: string;
    invalidName: boolean;
  } | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    const teamName = normalizeTeamName(name);
    if (teamName === null) {
      setError({ text: NAME_RULE, invalidName: true });
      nameInput.current?.focus();
      return;
    }

    setPending(true);
    setError(null);
    try {
      onCreated(await apiClient.createTeam({ name: teamName, sport }));
    } catch (failure) {
      const message = teamErrorMessage(
        failure,
        "Impossible de créer l’équipe. Réessaie.",
      );
      if (teamErrorCode(failure) === "ALREADY_IN_TEAM") {
        onAlreadyInTeam(message);
        return;
      }
      setError({ text: message, invalidName: false });
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="sq-team-card" aria-labelledby={titleId}>
      <FriendsSectionHeading
        id={titleId}
        icon={addCircleOutline}
        title="Créer une équipe"
        subtitle="Tu en deviendras le capitaine"
      />

      <form
        className="sq-team-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="sq-team-field">
          <label className="sq-team-field-label" htmlFor={nameId}>
            Nom de l’équipe
          </label>
          <input
            ref={nameInput}
            id={nameId}
            className="sq-team-input"
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            value={name}
            aria-invalid={error?.invalidName === true}
            aria-describedby={
              error?.invalidName ? `${hintId} ${errorId}` : hintId
            }
            onChange={(event) => setName(event.target.value)}
          />
          <p id={hintId} className="sq-team-hint">
            De {TEAM_NAME_MIN_LENGTH} à {TEAM_NAME_MAX_LENGTH} caractères,
            visible par les joueurs que tu invites et les équipes que tu
            affrontes.
          </p>
        </div>

        <div className="sq-team-field">
          <span className="sq-team-field-label" aria-hidden="true">
            Sport de la semaine
          </span>
          <SportPicker
            value={sport}
            onChange={setSport}
            label="Sport de la semaine"
          />
          <p className="sq-team-hint">
            Il compte dès cette semaine. Tu pourras le changer pour les semaines
            suivantes.
          </p>
        </div>

        {error && (
          <p id={errorId} className="sq-team-error" role="alert">
            {error.text}
          </p>
        )}

        <button
          type="submit"
          className="sq-button-primary"
          aria-disabled={pending}
        >
          {pending ? "Création…" : "Créer l’équipe"}
        </button>
      </form>
    </section>
  );
}
