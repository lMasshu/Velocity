import { IonAlert, IonIcon } from "@ionic/react";
import {
  arrowBackOutline,
  calendarOutline,
  checkmarkCircle,
  peopleOutline,
  refreshOutline,
} from "ionicons/icons";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { apiClient, ApiError } from "../../../services/apiClient";
import { sportIcon } from "../../../services/friendActivityFormat";
import { teamErrorCode, teamErrorMessage } from "../teamErrors";
import type { DuelDetailDto, MyTeamDto } from "../../../services/teamsDto";
import { teamSportLabel } from "../teamFormat";
import { useTeamResource } from "../useTeamResource";
import { useDeadlineRefresh } from "./duelClock";
import DuelConfirmation from "./DuelConfirmation";
import {
  DUEL_PREPARATION_DURATION,
  duelStatusLabel,
  duelStatusTone,
  duelSummary,
  duelTimeline,
  formatConfirmedParticipants,
  formatDuelFormat,
  formatDuelMoment,
  formatSelectionCount,
  nextDuelDeadline,
  type DuelExpectedAction,
} from "./duelFormat";
import DuelPanelTitle from "./DuelPanelTitle";
import DuelParticipants from "./DuelParticipants";
import DuelScoreboard from "./DuelScoreboard";
import DuelSelectionEditor from "./DuelSelectionEditor";

export interface DuelDetailProps {
  duelId: string;
  /** Nom de l'équipe adverse lu dans la liste : titre affiché dès l'ouverture. */
  opponentName: string;
  /** Mon équipe actuelle : ses membres sont les joueurs sélectionnables. */
  team: MyTeamDto;
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est relu. */
  active: boolean;
  /** Heure de l'appareil (`useDuelClock`), pour le temps restant. */
  now: number;
  /**
   * Action attendue de moi, lue sur la carte : le détail s'ouvre directement sur l'écran de
   * confirmation (`confirm`) ou sur la sélection des participants (`select`).
   */
  intent?: DuelExpectedAction | null;
  /** Absent quand le détail est déplié dans sa carte : la carte se replie elle-même. */
  onBack?: () => void;
  /**
   * Détail déplié dans la carte du duel : sans barre de retour ni en-tête (la carte les
   * montre déjà), et le focus reste sur le bouton qui l'a déplié.
   */
  embedded?: boolean;
  /**
   * Mon équipe a déjà un duel en préparation ou en cours : une demande reçue reste lisible
   * et refusable, mais ne peut pas être acceptée (l'API répondrait `TEAM_DUEL_ALREADY_OPEN`).
   */
  teamBusy?: boolean;
  /** Équipe à qui mon équipe a proposé un duel : cette proposition tombe si j'en accepte un. */
  sentProposalTo?: string | null;
  /** Le duel a changé (action, échéance, duel disparu) : la liste des duels est relue. */
  onDuelChanged: () => void;
  /** Rôle perdu ou membres changés entre-temps : l'onglet relit mon équipe. */
  onTeamChanged: (notice?: string) => void;
}

type DuelAction =
  "accept" | "decline" | "cancel" | "select" | "confirm" | "withdraw";

/** Actions confirmées par une alerte avant l'envoi. */
type ConfirmedAction = "decline" | "cancel";

/** Élément qui reçoit le focus après une action dont le bouton a disparu ou changé. */
type FocusTarget = "detail" | "participation" | "selection";

interface Message {
  text: string;
  error: boolean;
}

interface ActionOptions {
  action: DuelAction;
  call: () => Promise<DuelDetailDto>;
  success: (updated: DuelDetailDto) => string;
  fallback: string;
  focus: FocusTarget;
  /** Fermeture de l'écran ouvert pour l'action, après son succès. */
  done?: () => void;
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** Refus qui révèle que le duel a changé entre-temps : il faut le relire. */
function isStateConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 404 || error.status === 409)
  );
}

/**
 * Détail d'un duel, relatif au lecteur : statut, échéances en heure locale, temps restant,
 * totaux des deux équipes, ma contribution, résultat identique des deux côtés, et la
 * sélection de mon côté seulement (jamais la liste ni les contributions adverses). Le
 * capitaine défié répond, chaque capitaine sélectionne ou annule avant le départ, et chaque
 * joueur sélectionné confirme lui-même sa participation.
 */
export default function DuelDetail({
  duelId,
  opponentName,
  team,
  active,
  now,
  intent = null,
  onBack,
  embedded = false,
  teamBusy = false,
  sentProposalTo = null,
  onDuelChanged,
  onTeamChanged,
}: DuelDetailProps) {
  const titleId = useId();
  const participationTitleId = useId();
  const calendarTitleId = useId();
  const busyHintId = useId();
  const selectionId = useId();
  const detailRef = useRef<HTMLElement>(null);
  const participationButton = useRef<HTMLButtonElement>(null);
  const selectionButton = useRef<HTMLButtonElement>(null);
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getDuel(duelId, signal),
    [duelId],
  );
  const { resource, reload, setData } = useTeamResource(load, active);
  const [pending, setPending] = useState<DuelAction | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [confirming, setConfirming] = useState(intent === "confirm");
  const [editingSelection, setEditingSelection] = useState(intent === "select");
  const [asking, setAsking] = useState<ConfirmedAction | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    target: FocusTarget;
  } | null>(null);

  const duel = resource.status === "ready" ? resource.data : null;
  const loadError = resource.status === "loading" ? null : resource.error;
  const gone = isNotFound(loadError);
  const reloading = resource.status === "ready" && resource.reloading;
  const myId = team.members.find((member) => member.isMe)?.player.id ?? null;

  /** Le duel et la liste sont relus : une échéance est passée ou une action a échoué. */
  const refresh = useCallback(() => {
    reload();
    onDuelChanged();
  }, [reload, onDuelChanged]);

  const deadline = duel === null ? null : nextDuelDeadline(duel);
  useDeadlineRefresh(deadline === null ? [] : [deadline], now, active, refresh);

  // À l'ouverture, le focus entre dans le détail : le bouton « Voir le duel » a disparu.
  // Déplié dans sa carte, il ne prend pas le focus : le bouton « Répondre au duel » reste.
  useLayoutEffect(() => {
    if (!embedded) detailRef.current?.focus();
  }, [embedded]);

  useLayoutEffect(() => {
    if (focusRequest === null) return;

    const targets = {
      detail: detailRef,
      participation: participationButton,
      selection: selectionButton,
    };
    (targets[focusRequest.target].current ?? detailRef.current)?.focus();
  }, [focusRequest]);

  // Duel devenu inaccessible (équipe quittée, identifiant inconnu) : la liste est relue.
  useEffect(() => {
    if (gone) onDuelChanged();
  }, [gone, onDuelChanged]);

  const fail = (failure: unknown, fallback: string) => {
    const text = teamErrorMessage(failure, fallback);
    const code = teamErrorCode(failure);
    if (code === "NO_TEAM" || code === "NOT_CAPTAIN") {
      // Mon rôle a changé : l'onglet relit l'équipe et annonce le refus, le duel est relu.
      refresh();
      onTeamChanged(text);
      return;
    }

    setMessage({ text, error: true });
    if (!isStateConflict(failure)) return;

    // Réponse, départ, sélection ou échéance survenus entre-temps : le duel est relu.
    refresh();
    if (code === "NOT_ENOUGH_MEMBERS" || text === "Joueur introuvable.") {
      onTeamChanged();
    }
  };

  const run = async ({
    action,
    call,
    success,
    fallback,
    focus,
    done,
  }: ActionOptions) => {
    if (pending) return;

    setPending(action);
    setMessage(null);
    try {
      const updated = await call();
      setData(updated);
      done?.();
      onDuelChanged();
      setMessage({ text: success(updated), error: false });
      setFocusRequest({ target: focus });
    } catch (failure) {
      fail(failure, fallback);
    } finally {
      setPending(null);
    }
  };

  const accept = () =>
    run({
      action: "accept",
      call: () => apiClient.answerDuel(duelId, true),
      success: (updated) =>
        updated.status === "preparing"
          ? `Duel accepté : chaque équipe a jusqu’au ${formatDuelMoment(updated.pendingUntil, now)} pour sélectionner et confirmer ses participants.`
          : "Duel accepté.",
      fallback: "Impossible d’accepter le duel. Réessaie.",
      focus: "detail",
    });

  const decline = () =>
    run({
      action: "decline",
      call: () => apiClient.answerDuel(duelId, false),
      success: () => "Duel refusé.",
      fallback: "Impossible de refuser le duel. Réessaie.",
      focus: "detail",
    });

  const cancel = () =>
    run({
      action: "cancel",
      call: () => apiClient.cancelDuel(duelId),
      success: () => "Duel annulé.",
      fallback: "Impossible d’annuler le duel. Réessaie.",
      focus: "detail",
    });

  const saveSelection = (playerIds: string[]) =>
    run({
      action: "select",
      call: () => apiClient.selectDuelParticipants(duelId, playerIds),
      success: (updated) =>
        `Sélection enregistrée : ${formatSelectionCount(playerIds.length, updated.participantCount)}.`,
      fallback: "Impossible d’enregistrer la sélection. Réessaie.",
      focus: "selection",
      done: () => setEditingSelection(false),
    });

  const confirmParticipation = () =>
    run({
      action: "confirm",
      call: () => apiClient.confirmDuelParticipation(duelId),
      success: (updated) =>
        updated.status === "active"
          ? `Le duel a commencé ! Compétition jusqu’au ${formatDuelMoment(updated.competitionEndsAt, now)}.`
          : `Participation confirmée. Le duel commencera quand chaque équipe comptera ${formatConfirmedParticipants(updated.participantCount)}.`,
      fallback: "Impossible de confirmer ta participation. Réessaie.",
      focus: "participation",
      done: () => setConfirming(false),
    });

  const withdraw = () =>
    run({
      action: "withdraw",
      call: () => apiClient.withdrawDuelConfirmation(duelId),
      success: () => "Confirmation retirée.",
      fallback: "Impossible de retirer ta confirmation. Réessaie.",
      focus: "participation",
    });

  /** Réessai : son bouton disparaît avec l'erreur, le focus reste dans le détail. */
  const retry = () => {
    reload();
    detailRef.current?.focus();
  };

  const renderParticipation = (current: DuelDetailDto) => {
    if (current.status !== "preparing" || !current.me.selected) return null;

    if (confirming && !current.me.confirmed) {
      return (
        <DuelConfirmation
          duel={current}
          now={now}
          pending={pending === "confirm"}
          onConfirm={() => void confirmParticipation()}
          onCancel={() => {
            setConfirming(false);
            setFocusRequest({ target: "participation" });
          }}
        />
      );
    }

    const confirmed = current.me.confirmed;
    return (
      <section className="sq-duel-block" aria-labelledby={participationTitleId}>
        <h5 id={participationTitleId} className="sq-duel-block-title">
          Ta participation
        </h5>
        {confirmed ? (
          <>
            <p className="sq-duel-state is-done">
              <IonIcon icon={checkmarkCircle} aria-hidden="true" />
              Tu as confirmé ta participation.
            </p>
            <p className="sq-team-hint">
              Tu peux la retirer tant que le duel n’a pas commencé.
            </p>
          </>
        ) : (
          <p className="sq-duel-text">
            Tu fais partie de la sélection : confirme ta participation pour que
            le duel puisse commencer.
          </p>
        )}
        {/* Même bouton avant et après la confirmation : le focus y reste. */}
        <button
          ref={participationButton}
          type="button"
          className={`sq-team-button ${confirmed ? "sq-button-secondary is-compact" : "sq-button-primary"}`}
          aria-disabled={pending !== null}
          onClick={() => {
            if (pending) return;
            if (confirmed) {
              void withdraw();
              return;
            }
            setMessage(null);
            setConfirming(true);
          }}
        >
          {confirmed
            ? pending === "withdraw"
              ? "Retrait…"
              : "Retirer ma confirmation"
            : "Confirmer ma participation"}
        </button>
      </section>
    );
  };

  const renderAnswer = (current: DuelDetailDto) => {
    if (current.status !== "proposed" || current.myTeam.side !== "challenged") {
      return null;
    }
    if (current.me.role !== "captain") return null;
    // Un duel d'une ancienne équipe ne dépend pas des duels de l'équipe actuelle.
    const busy = teamBusy && current.myTeam.id === team.id;

    return (
      <div className="sq-duel-block">
        <div className="sq-team-actions">
          <button
            type="button"
            className="sq-button-primary sq-team-button"
            aria-disabled={pending !== null || busy}
            aria-describedby={busy ? busyHintId : undefined}
            onClick={() => {
              if (!pending && !busy) void accept();
            }}
          >
            {pending === "accept" ? "Acceptation…" : "Accepter le duel"}
          </button>
          <button
            type="button"
            className="sq-button-secondary sq-team-button is-danger"
            aria-disabled={pending !== null}
            onClick={() => {
              if (!pending) setAsking("decline");
            }}
          >
            {pending === "decline" ? "Refus…" : "Refuser le duel"}
          </button>
        </div>
        {busy ? (
          <p id={busyHintId} className="sq-team-hint">
            Ton équipe a déjà un duel en préparation ou en cours : tu pourras
            accepter celui-ci une fois l’autre terminé ou annulé.
          </p>
        ) : (
          <p className="sq-team-hint">
            En acceptant, chaque équipe aura {DUEL_PREPARATION_DURATION} pour
            sélectionner et confirmer ses participants.
            {sentProposalTo &&
              ` Ta proposition à l’équipe ${sentProposalTo} sera annulée.`}
          </p>
        )}
      </div>
    );
  };

  const renderSelection = (current: DuelDetailDto) => {
    if (
      current.status !== "preparing" ||
      current.me.role !== "captain" ||
      current.lineup === null
    ) {
      return null;
    }

    return (
      <div className="sq-duel-block">
        <button
          ref={selectionButton}
          type="button"
          className={`sq-team-button ${current.lineup.length === 0 ? "sq-button-primary" : "sq-button-secondary"}`}
          aria-expanded={editingSelection}
          aria-controls={selectionId}
          onClick={() => {
            setMessage(null);
            setEditingSelection((open) => !open);
          }}
        >
          <IonIcon icon={peopleOutline} aria-hidden="true" />
          {current.lineup.length === 0
            ? "Sélectionner les participants"
            : "Modifier la sélection"}
        </button>
        {editingSelection && (
          <DuelSelectionEditor
            id={selectionId}
            duel={current}
            team={team}
            pending={pending === "select"}
            onSave={(playerIds) => void saveSelection(playerIds)}
            onCancel={() => {
              setEditingSelection(false);
              setFocusRequest({ target: "selection" });
            }}
          />
        )}
      </div>
    );
  };

  const renderCancel = (current: DuelDetailDto) => {
    const cancellable =
      current.status === "preparing" ||
      (current.status === "proposed" && current.myTeam.side === "challenger");
    if (!cancellable || current.me.role !== "captain") return null;

    return (
      <div className="sq-duel-block">
        <button
          type="button"
          className="sq-button-secondary sq-team-button sq-duel-cancel"
          aria-disabled={pending !== null}
          onClick={() => {
            if (!pending) setAsking("cancel");
          }}
        >
          {pending === "cancel" ? "Annulation…" : "Annuler le duel"}
        </button>
      </div>
    );
  };

  const shownName = duel?.opponent.name ?? opponentName;
  const participation = duel && renderParticipation(duel);
  // Ma confirmation attendue passe en tête, comme la réponse : c'est ce que j'ai à faire.
  // Une fois donnée, elle rejoint les participants.
  const participationExpected =
    duel !== null && participation !== null && !duel.me.confirmed;
  const answer = duel && renderAnswer(duel);
  const selection = duel && renderSelection(duel);
  const scoresShown =
    duel !== null && (duel.status === "active" || duel.status === "syncing");

  return (
    <section
      ref={detailRef}
      tabIndex={-1}
      className={`sq-duel-detail${embedded ? " is-embedded" : ""}`}
      aria-labelledby={embedded ? undefined : titleId}
      aria-label={embedded ? `Duel contre ${shownName}` : undefined}
    >
      {!embedded && (
        <div className="sq-duel-detail-bar">
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={onBack}
          >
            <IonIcon icon={arrowBackOutline} aria-hidden="true" />
            Retour aux duels
          </button>
          {scoresShown && !gone && (
            <button
              type="button"
              className="sq-button-secondary sq-team-button"
              aria-disabled={reloading}
              onClick={() => {
                if (!reloading) refresh();
              }}
            >
              <IonIcon icon={refreshOutline} aria-hidden="true" />
              {reloading ? "Actualisation…" : "Actualiser"}
            </button>
          )}
        </div>
      )}

      {/* En-tête : titre, statut, faits et situation se lisent d'un bloc, sans carte. */}
      <div className="sq-duel-intro">
        {!embedded && (
          <div className="sq-duel-head">
            <h3 id={titleId} className="sq-duel-title">
              Duel contre {shownName}
            </h3>
            {duel !== null && !gone && (
              <span
                className={`sq-duel-badge is-${duelStatusTone(duel.status)}`}
              >
                {duelStatusLabel(duel.status)}
              </span>
            )}
          </div>
        )}
        {duel && !gone && (
          <>
            {!embedded && (
              <ul className="sq-team-facts" role="list">
                <li className="sq-team-fact">
                  <IonIcon icon={sportIcon(duel.sport)} aria-hidden="true" />
                  {teamSportLabel(duel.sport)}
                </li>
                <li className="sq-team-fact">
                  {formatDuelFormat(duel.participantCount)}
                </li>
              </ul>
            )}
            {duel.myTeam.id !== team.id && (
              <p className="sq-team-hint">
                Tu participes avec ton ancienne équipe {duel.myTeam.name}.
              </p>
            )}
            <p className="sq-duel-lead">{duelSummary(duel)}</p>
          </>
        )}
      </div>

      {resource.status === "loading" && (
        <p className="sq-team-status" role="status">
          Chargement du duel…
        </p>
      )}

      {gone && (
        <div className="sq-team-error" role="alert">
          <p>
            {teamErrorMessage(loadError, "Duel introuvable.")} Il n’est plus
            accessible depuis ton équipe.
          </p>
        </div>
      )}

      {!gone && resource.status === "failed" && (
        <div className="sq-team-error" role="alert">
          <p>Impossible de charger le duel.</p>
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {duel && !gone && (
        <>
          {/* Réponse à une demande : en tête, c'est la seule chose à faire. */}
          {answer && <div className="sq-duel-actions">{answer}</div>}
          {participationExpected && (
            <div className="sq-duel-actions">{participation}</div>
          )}

          <DuelScoreboard duel={duel} />

          <section className="sq-duel-panel" aria-labelledby={calendarTitleId}>
            <DuelPanelTitle
              id={calendarTitleId}
              icon={calendarOutline}
              title="Calendrier"
            />
            <dl className="sq-duel-timeline">
              {duelTimeline(duel, now).map((row) => {
                // « date (dans 2j:…) » : le délai passe sous la date, sans parenthèses.
                const split = row.value.match(/^(.*) \((dans .+)\)$/);
                return (
                  <div key={row.label} className="sq-duel-timeline-row">
                    <dt>{row.label}</dt>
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
          </section>

          {/* Retirer sa confirmation, choisir les participants : entre le titre
              « Participants » et les listes qu'ils modifient. */}
          <DuelParticipants
            duel={duel}
            myId={myId}
            actions={
              (participation && !participationExpected) || selection ? (
                <div className="sq-duel-actions">
                  {!participationExpected && participation}
                  {selection}
                </div>
              ) : null
            }
          />
          <div className="sq-duel-danger">{renderCancel(duel)}</div>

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

          {loadError !== null && (
            <div className="sq-team-error" role="alert">
              <p>Impossible d’actualiser le duel.</p>
              <button
                type="button"
                className="sq-button-secondary sq-team-button"
                onClick={retry}
              >
                Réessayer
              </button>
            </div>
          )}
        </>
      )}

      <IonAlert
        isOpen={asking !== null}
        header={
          asking === "decline"
            ? `Refuser le duel contre ${shownName} ?`
            : `Annuler le duel contre ${shownName} ?`
        }
        message={
          asking === "decline"
            ? "Une nouvelle proposition sera nécessaire pour affronter cette équipe."
            : "Les sélections et les confirmations des deux équipes seront perdues."
        }
        buttons={[
          { text: "Retour", role: "cancel" },
          {
            text: asking === "decline" ? "Refuser le duel" : "Annuler le duel",
            role: "confirm",
          },
        ]}
        onDidDismiss={(event) => {
          const asked = asking;
          setAsking(null);
          // L'action part après la fermeture, une fois le focus rendu par Ionic.
          if (asked === null || event.detail.role !== "confirm") return;
          if (asked === "decline") void decline();
          else void cancel();
        }}
      />
    </section>
  );
}
