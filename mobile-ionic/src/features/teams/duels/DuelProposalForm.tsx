import { IonIcon } from "@ionic/react";
import { closeOutline, searchOutline } from "ionicons/icons";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { SportType } from "../../../services/activityStats";
import { apiClient, ApiError } from "../../../services/apiClient";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import { teamErrorCode, teamErrorMessage } from "../teamErrors";
import {
  DUEL_MAX_PARTICIPANTS,
  DUEL_MIN_PARTICIPANTS,
  normalizeTeamSearch,
  TEAM_SEARCH_MAX_LENGTH,
  TEAM_SEARCH_MIN_LENGTH,
  type DuelDetailDto,
  type MyTeamDto,
  type TeamSummaryDto,
} from "../../../services/teamsDto";
import SportPicker from "../../../components/SportPicker";
import TeamAvatar from "../TeamAvatar";
import TeamProfileLink from "../TeamProfileLink";
import { formatMemberCount, teamSportLabel } from "../teamFormat";
import {
  DUEL_COMPETITION_DURATION,
  DUEL_PROPOSAL_DURATION,
  DUEL_SYNC_DURATION,
  formatDuelFormat,
} from "./duelFormat";

/** Délai avant d'interroger l'API pendant la frappe, comme la recherche de joueurs. */
export const DUEL_SEARCH_DEBOUNCE_MS = 250;

export interface DuelProposalFormProps {
  id: string;
  /** Mon équipe, dont je suis capitaine : ses membres visibles bornent le nombre de participants. */
  team: MyTeamDto;
  /** Page Amis affichée, onglet Équipes sélectionné : sinon aucune recherche ne part. */
  active: boolean;
  /** Duel proposé : le capitaine défié a 48 h pour répondre. */
  onProposed: (duel: DuelDetailDto) => void;
  onCancel: () => void;
  /** Mon équipe a déjà un duel ouvert (un seul à la fois, #199) : la liste est relue. */
  onDuelsChanged: () => void;
  /** Équipe quittée, rôle perdu ou membres changés entre-temps : l'onglet relit l'équipe. */
  onTeamChanged: (notice?: string) => void;
}

type SearchState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "done"; query: string; teams: TeamSummaryDto[]; hasMore: boolean }
  | { status: "failed"; message: string };

/** Nombre de participants le plus grand qu'acceptent les deux équipes. */
function maxParticipants(
  team: MyTeamDto,
  opponent: TeamSummaryDto | null,
): number {
  const limit = Math.min(
    DUEL_MAX_PARTICIPANTS,
    team.members.length,
    opponent?.memberCount ?? DUEL_MAX_PARTICIPANTS,
  );
  return Math.max(DUEL_MIN_PARTICIPANTS, limit);
}

/**
 * Proposition d'un duel par le capitaine : une équipe adverse trouvée par son nom, le sport
 * du duel et le nombre de participants par équipe, de 1 au plus petit effectif des deux
 * équipes (20 au plus).
 */
export default function DuelProposalForm({
  id,
  team,
  active,
  onProposed,
  onCancel,
  onDuelsChanged,
  onTeamChanged,
}: DuelProposalFormProps) {
  const titleId = useId();
  const searchId = useId();
  const searchHintId = useId();
  const sortId = useId();
  const countId = useId();
  const countHintId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const opponentRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"name" | "members">("name");
  const [page, setPage] = useState(1);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [results, setResults] = useState<SearchState>({ status: "idle" });
  const [opponent, setOpponent] = useState<TeamSummaryDto | null>(null);
  const [sport, setSport] = useState<SportType>(team.sport.current);
  const [count, setCount] = useState(DUEL_MIN_PARTICIPANTS);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Élément qui reçoit le focus après le rendu, quand le bouton utilisé a disparu. */
  const [focusRequest, setFocusRequest] = useState<{
    target: "opponent" | "search";
  } | null>(null);
  const search = query.trim() === "" ? "" : normalizeTeamSearch(query);
  const max = maxParticipants(team, opponent);
  const participantCount = Math.min(count, max);

  // Équipes dont le nom contient la recherche, après une courte pause de frappe. La lecture
  // précédente est abandonnée ; rien ne part pendant la visite d'une autre page.
  useEffect(() => {
    if (search === null) {
      setResults({ status: "idle" });
      return;
    }
    if (!active || opponent) return;

    const controller = new AbortController();
    setResults({ status: "searching" });
    const timer = window.setTimeout(
      () => {
        apiClient.searchTeams(search, controller.signal, sort, page).then(
          ({ teams, hasMore }) => {
            if (!controller.signal.aborted) {
              setResults({ status: "done", query: search, teams, hasMore });
            }
          },
          (failure: unknown) => {
            if (controller.signal.aborted) return;
            const message = teamErrorMessage(
              failure,
              "Recherche impossible pour le moment.",
            );
            if (teamErrorCode(failure) === "NO_TEAM") {
              onTeamChanged(message);
              return;
            }
            setResults({ status: "failed", message });
          },
        );
      },
      search === "" ? 0 : DUEL_SEARCH_DEBOUNCE_MS,
    );

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, search, sort, page, opponent, onTeamChanged, searchAttempt]);

  useLayoutEffect(() => {
    if (focusRequest === null) return;
    const target =
      focusRequest.target === "opponent" ? opponentRef : searchInput;
    target.current?.focus();
  }, [focusRequest]);

  /** Le bouton « Choisir » disparaît avec les résultats : le focus passe à l'équipe choisie. */
  const choose = (found: TeamSummaryDto) => {
    setOpponent(found);
    setError(null);
    setFocusRequest({ target: "opponent" });
  };

  /** Le bouton « Changer » disparaît : le focus revient au champ de recherche. */
  const changeOpponent = () => {
    setOpponent(null);
    setFocusRequest({ target: "search" });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (opponent === null) {
      setError("Choisis d’abord l’équipe adverse.");
      searchInput.current?.focus();
      return;
    }

    setPending(true);
    setError(null);
    try {
      onProposed(
        await apiClient.proposeDuel({
          opponentTeamId: opponent.id,
          sport,
          participantCount,
        }),
      );
    } catch (failure) {
      const text = teamErrorMessage(
        failure,
        "Impossible de proposer le duel. Réessaie.",
      );
      const code = teamErrorCode(failure);
      if (code === "NO_TEAM" || code === "NOT_CAPTAIN") {
        onTeamChanged(text);
        return;
      }
      if (code === "NOT_ENOUGH_MEMBERS") onTeamChanged();
      if (code === "TEAM_DUEL_ALREADY_OPEN") onDuelsChanged();
      // Équipe fermée, blocage apparu entre les deux équipes, ou adversaire déjà en duel :
      // il faut en choisir une autre.
      if (
        code === "OPPONENT_DUEL_ALREADY_OPEN" ||
        (failure instanceof ApiError && failure.status === 404)
      ) {
        setOpponent(null);
        setFocusRequest({ target: "search" });
      }
      setError(text);
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="sq-team-subsection" aria-labelledby={titleId}>
      <h3 id={titleId} className="sq-team-subtitle">
        Proposer un duel
      </h3>

      <form
        id={id}
        className="sq-team-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        {opponent ? (
          <div
            ref={opponentRef}
            tabIndex={-1}
            className="sq-duel-opponent"
            role="group"
            aria-label="Équipe adverse"
          >
            <TeamAvatar
              teamId={opponent.id}
              username={opponent.name}
              avatarUrl={opponent.avatarUrl}
            />
            <div className="sq-team-row-body">
              <span className="sq-team-player-meta">Équipe adverse</span>
              <span className="sq-team-player-name">
                <span className="sq-team-player-username">{opponent.name}</span>
              </span>
              <span className="sq-team-player-meta">
                {formatMemberCount(opponent.memberCount)} ·{" "}
                {teamSportLabel(opponent.sport)} cette semaine
              </span>
            </div>
            <button
              type="button"
              className="sq-button-secondary sq-team-button"
              aria-label="Changer d’équipe adverse"
              onClick={changeOpponent}
            >
              Changer
            </button>
          </div>
        ) : (
          <div className="sq-team-field sq-duel-finder">
            <div className="sq-duel-finder-head">
              <label className="sq-team-field-label" htmlFor={searchId}>
                Rechercher l’équipe adverse
              </label>
              <div className="sq-duel-search">
                <IonIcon icon={searchOutline} aria-hidden="true" />
                <input
                  ref={searchInput}
                  id={searchId}
                  className="sq-team-input"
                  type="search"
                  autoComplete="off"
                  enterKeyHint="search"
                  placeholder="Nom de l’équipe"
                  maxLength={TEAM_SEARCH_MAX_LENGTH}
                  value={query}
                  aria-describedby={searchHintId}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                  onKeyDown={(event) => {
                    // La recherche part pendant la frappe : Entrée n'envoie pas la proposition.
                    if (event.key === "Enter") event.preventDefault();
                  }}
                />
                {query !== "" && (
                  <button
                    type="button"
                    className="sq-duel-search-clear"
                    aria-label="Effacer la recherche"
                    onClick={() => {
                      setQuery("");
                      setPage(1);
                      searchInput.current?.focus();
                    }}
                  >
                    <IonIcon icon={closeOutline} aria-hidden="true" />
                  </button>
                )}
              </div>
              <p id={searchHintId} className="sq-team-hint">
                Parcours la liste ou filtre-la par nom, dès{" "}
                {TEAM_SEARCH_MIN_LENGTH} caractères.
              </p>

              <div className="sq-duel-search-sort">
                <label className="sq-team-field-label" htmlFor={sortId}>
                  Trier par
                </label>
                <select
                  id={sortId}
                  className="sq-team-input sq-duel-select"
                  value={sort}
                  onChange={(event) => {
                    setSort(
                      event.target.value === "members" ? "members" : "name",
                    );
                    setPage(1);
                  }}
                >
                  <option value="name">Nom (A à Z)</option>
                  <option value="members">Plus de membres</option>
                </select>
              </div>
            </div>

            <div className="sq-duel-finder-results">
              {results.status === "searching" && (
                <p className="sq-team-status" role="status">
                  Recherche…
                </p>
              )}

              {results.status === "failed" && (
                <div className="sq-team-error" role="alert">
                  <p>{results.message}</p>
                  <button
                    type="button"
                    className="sq-button-secondary sq-team-button"
                    onClick={() => {
                      searchInput.current?.focus();
                      setSearchAttempt((attempt) => attempt + 1);
                    }}
                  >
                    Réessayer la recherche
                  </button>
                </div>
              )}

              {results.status === "done" && results.teams.length === 0 && (
                <p className="sq-team-status" role="status">
                  {results.query
                    ? `Aucune équipe ne correspond à « ${results.query} ».`
                    : "Aucune équipe adverse à afficher."}
                </p>
              )}
              {(page > 1 || (results.status === "done" && results.hasMore)) && (
                <div
                  className="sq-team-actions"
                  aria-label="Pages des équipes"
                  role="group"
                >
                  <button
                    type="button"
                    className="sq-button-secondary sq-team-button"
                    disabled={page === 1 || results.status === "searching"}
                    onClick={() => setPage(page - 1)}
                  >
                    Précédent
                  </button>
                  <span className="sq-team-hint" role="status">
                    Page {formatMetricNumber(page)}
                  </span>
                  <button
                    type="button"
                    className="sq-button-secondary sq-team-button"
                    disabled={results.status !== "done" || !results.hasMore}
                    onClick={() => setPage(page + 1)}
                  >
                    Suivant
                  </button>
                </div>
              )}

              {results.status === "done" && results.teams.length > 0 && (
                <ul
                  className="sq-team-list"
                  role="list"
                  aria-label="Équipes trouvées"
                >
                  {results.teams.map((found) => (
                    <li key={found.id} className="sq-team-row">
                      <TeamAvatar
                        teamId={found.id}
                        username={found.name}
                        avatarUrl={found.avatarUrl}
                      />
                      <div className="sq-team-row-body">
                        <span className="sq-team-player-name">
                          <span className="sq-team-player-username">
                            <TeamProfileLink
                              teamId={found.id}
                              label={`Profil de l’équipe ${found.name}`}
                            >
                              {found.name}
                            </TeamProfileLink>
                          </span>
                        </span>
                        <span className="sq-team-player-meta">
                          {formatMemberCount(found.memberCount)} ·{" "}
                          {teamSportLabel(found.sport)} cette semaine
                        </span>
                      </div>
                      <button
                        type="button"
                        className="sq-button-secondary sq-team-button"
                        aria-label={`Choisir l’équipe ${found.name}`}
                        onClick={() => choose(found)}
                      >
                        Choisir
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <div className="sq-team-field">
          <span className="sq-team-field-label" aria-hidden="true">
            Sport du duel
          </span>
          <SportPicker
            value={sport}
            onChange={setSport}
            label="Sport du duel"
          />
          <p className="sq-team-hint">
            Seules les sorties de ce sport compteront.
          </p>
        </div>

        <div className="sq-team-field">
          <label className="sq-team-field-label" htmlFor={countId}>
            Participants par équipe
          </label>
          <select
            id={countId}
            className="sq-team-input sq-duel-select"
            value={participantCount}
            aria-describedby={countHintId}
            onChange={(event) => setCount(Number(event.target.value))}
          >
            {Array.from({ length: max }, (_, index) => index + 1).map(
              (option) => (
                <option key={option} value={option}>
                  {formatDuelFormat(option)}
                </option>
              ),
            )}
          </select>
          <p id={countHintId} className="sq-team-hint">
            De {formatMetricNumber(DUEL_MIN_PARTICIPANTS)} à{" "}
            {formatMetricNumber(max)}, selon les membres de chaque équipe (
            {formatMemberCount(team.members.length)} dans la tienne
            {opponent &&
              `, ${formatMemberCount(opponent.memberCount)} chez ${opponent.name}`}
            ).
          </p>
        </div>

        <p className="sq-team-hint">
          Le capitaine de l’équipe adverse aura {DUEL_PROPOSAL_DURATION} pour
          répondre. Ensuite, chaque capitaine sélectionne ses participants, qui
          confirment eux-mêmes leur participation. Le duel dure{" "}
          {DUEL_COMPETITION_DURATION} de compétition, puis {DUEL_SYNC_DURATION}{" "}
          de synchronisation.
        </p>

        {error && (
          <p className="sq-team-error" role="alert">
            {error}
          </p>
        )}

        <div className="sq-team-actions">
          <button
            type="submit"
            className="sq-button-primary sq-team-button"
            aria-disabled={pending}
          >
            {pending ? "Envoi…" : "Proposer le duel"}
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
      </form>
    </section>
  );
}
