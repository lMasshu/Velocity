import { IonIcon } from "@ionic/react";
import { addCircleOutline } from "ionicons/icons";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { apiClient } from "../../services/apiClient";
import { duelOutline } from "../../components/customIcons";
import {
  isOpenDuelStatus,
  type DuelDetailDto,
  type DuelDto,
  type MyTeamDto,
  type TeamRole,
} from "../../services/teamsDto";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import DuelDetail from "./duels/DuelDetail";
import DuelList from "./duels/DuelList";
import DuelProposalForm from "./duels/DuelProposalForm";
import { useDeadlineRefresh, useDuelClock } from "./duels/duelClock";
import {
  duelExpectedAction,
  formatDuelMoment,
  nextDuelDeadline,
  type DuelExpectedAction,
} from "./duels/duelFormat";
import { useTeamResource } from "./useTeamResource";
import "./duels/Duels.css";

/** Props de la section des duels, montée par l'écran Mon équipe (MyTeamView). */
export interface TeamDuelsProps {
  /** Mon équipe telle que renvoyée par l'API : identifiant, nom, membres visibles, sport. */
  team: MyTeamDto;
  /** Mon rôle (`team.myRole`) : seul le capitaine propose, accepte, sélectionne et annule. */
  myRole: TeamRole;
  /**
   * Page Amis affichée et onglet Équipes sélectionné. Faux pendant la visite d'un profil :
   * rien n'est chargé ni minuté tant qu'il l'est.
   */
  active: boolean;
  /**
   * À appeler quand une action révèle que l'équipe a changé (`NO_TEAM`, `NOT_CAPTAIN`) :
   * l'onglet relit mon équipe et affiche `notice` en tête, avec le focus.
   */
  onTeamChanged: (notice?: string) => void;
}

interface OpenedDuel {
  id: string;
  opponentName: string;
  /** Action attendue de moi à l'ouverture : le détail s'ouvre directement dessus. */
  intent: DuelExpectedAction | null;
}

/** Annonce d'un duel proposé, avec le délai de réponse en heure locale. */
function proposalNotice(duel: DuelDetailDto, now: number): string {
  const sent = `Duel proposé à l’équipe ${duel.opponent.name}.`;
  return duel.status === "proposed"
    ? `${sent} Son capitaine a jusqu’au ${formatDuelMoment(duel.pendingUntil, now)} pour répondre.`
    : sent;
}

/**
 * Duels de mon équipe : la liste (en cours et à venir, puis terminés), la proposition d'un
 * duel par le capitaine, et le détail d'un duel à la place de la liste. Les données ne
 * sont lues que lorsque l'onglet est affiché ; le temps restant suit l'horloge de
 * l'appareil, et une échéance passée fait relire les duels.
 */
export default function TeamDuels({
  team,
  myRole,
  active,
  onTeamChanged,
}: TeamDuelsProps) {
  const titleId = useId();
  const formId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const proposeButton = useRef<HTMLButtonElement>(null);
  const openButtons = useRef(new Map<string, HTMLButtonElement>());
  const loadDuels = useCallback(
    (signal: AbortSignal) => apiClient.getDuels(signal),
    [],
  );
  const { resource, reload } = useTeamResource(loadDuels, active);
  const now = useDuelClock(active);
  const [opened, setOpened] = useState<OpenedDuel | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const isCaptain = myRole === "captain";
  const duels = resource.status === "ready" ? resource.data : null;
  // Un seul duel engagé à la fois par équipe (#199) ; une proposition reçue n'engage pas
  // tant qu'elle n'est pas acceptée. La liste lue fait foi, mais elle garde aussi les duels
  // d'une ancienne équipe où je reste participant : seuls ceux de mon équipe actuelle comptent.
  const hasOpenDuel =
    duels?.some(
      (duel) =>
        duel.myTeam.id === team.id &&
        isOpenDuelStatus(duel.status) &&
        !(duel.status === "proposed" && duel.myTeam.side === "challenged"),
    ) ?? false;

  // Duel accepté de mon équipe (préparation, compétition, synchronisation) : les demandes
  // reçues restent en attente mais ne peuvent pas être acceptées.
  const inDuel =
    duels?.some(
      (duel) =>
        duel.myTeam.id === team.id &&
        isOpenDuelStatus(duel.status) &&
        duel.status !== "proposed",
    ) ?? false;
  // Proposition envoyée par mon équipe : elle est annulée si j'accepte une demande reçue.
  const sentProposalTo =
    duels?.find(
      (duel) =>
        duel.myTeam.id === team.id &&
        duel.status === "proposed" &&
        duel.myTeam.side === "challenger",
    )?.opponent.name ?? null;

  // Un duel s'est ouvert pendant la saisie : le formulaire se referme pour de bon.
  useEffect(() => {
    if (hasOpenDuel) setProposing(false);
  }, [hasOpenDuel]);

  const deadlines = (duels ?? []).flatMap((duel) => {
    const deadline = nextDuelDeadline(duel);
    return deadline === null ? [] : [deadline];
  });
  useDeadlineRefresh(deadlines, now, active && opened === null, reload);

  // Retour du détail : le focus revient au bouton qui l'a ouvert, sinon à la section.
  useLayoutEffect(() => {
    if (opened !== null || returnTo === null) return;
    (openButtons.current.get(returnTo) ?? sectionRef.current)?.focus();
  }, [opened, returnTo]);

  const registerOpenButton = useCallback(
    (duelId: string, button: HTMLButtonElement | null) => {
      if (button) openButtons.current.set(duelId, button);
      else openButtons.current.delete(duelId);
    },
    [],
  );

  const openDuel = (duel: DuelDto) => {
    setNotice(null);
    setProposing(false);
    setOpened({
      id: duel.id,
      opponentName: duel.opponent.name,
      intent: duelExpectedAction(duel),
    });
  };

  const closeDuel = () => {
    if (opened) setReturnTo(opened.id);
    setOpened(null);
  };

  const showProposed = (duel: DuelDetailDto) => {
    setProposing(false);
    setNotice(proposalNotice(duel, now));
    reload();
    // Le formulaire se referme : le focus revient au bouton qui l'a ouvert.
    proposeButton.current?.focus();
  };

  /** Réessai : son bouton disparaît avec l'erreur, le focus reste dans la section. */
  const retry = () => {
    reload();
    sectionRef.current?.focus();
  };

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-duels"
      aria-labelledby={titleId}
    >
      {/* Le panneau « Duels » ne contient que l'en-tête et les actions : les cartes des duels
          sont posées en dessous, pour ne pas lire une carte dans une carte. */}
      <div className="sq-team-card">
        <FriendsSectionHeading
          id={titleId}
          icon={duelOutline}
          title="Duels"
          subtitle={`${team.name} face à une autre équipe, sur la distance cumulée`}
        />

        {opened ? (
          <DuelDetail
            key={opened.id}
            duelId={opened.id}
            opponentName={opened.opponentName}
            team={team}
            active={active}
            now={now}
            intent={opened.intent}
            onBack={closeDuel}
            teamBusy={inDuel}
            sentProposalTo={sentProposalTo}
            onDuelChanged={reload}
            onTeamChanged={onTeamChanged}
          />
        ) : (
          <>
            {isCaptain && (
              <button
                ref={proposeButton}
                type="button"
                className="sq-button-primary sq-team-button sq-duels-propose"
                aria-expanded={proposing}
                aria-controls={formId}
                aria-disabled={hasOpenDuel}
                aria-describedby={hasOpenDuel ? `${formId}-busy` : undefined}
                onClick={() => {
                  if (hasOpenDuel) return;
                  setNotice(null);
                  setProposing((open) => !open);
                }}
              >
                <IonIcon icon={addCircleOutline} aria-hidden="true" />
                Proposer un duel
              </button>
            )}

            {isCaptain && hasOpenDuel && (
              <p id={`${formId}-busy`} className="sq-team-hint">
                Ton équipe a déjà un duel en cours : tu pourras en proposer un
                autre une fois celui-ci terminé.
              </p>
            )}

            {isCaptain && proposing && (
              <DuelProposalForm
                id={formId}
                team={team}
                active={active}
                onProposed={showProposed}
                onCancel={() => {
                  setProposing(false);
                  proposeButton.current?.focus();
                }}
                onDuelsChanged={reload}
                onTeamChanged={onTeamChanged}
              />
            )}

            {notice && (
              <p className="sq-team-status is-success" role="status">
                {notice}
              </p>
            )}

            {resource.status === "loading" && (
              <p className="sq-team-status" role="status">
                Chargement des duels…
              </p>
            )}

            {resource.status === "failed" && (
              <div className="sq-team-error" role="alert">
                <p>Impossible de charger les duels.</p>
                <button
                  type="button"
                  className="sq-button-secondary sq-team-button"
                  onClick={retry}
                >
                  Réessayer
                </button>
              </div>
            )}

            {duels && duels.length === 0 && (
              <>
                <p className="sq-team-empty">Aucun duel pour le moment.</p>
                <p className="sq-team-hint">
                  {isCaptain
                    ? "Défie une autre équipe avec « Proposer un duel » : la distance cumulée des participants de chaque équipe désignera l’équipe gagnante."
                    : "Ton capitaine peut défier une autre équipe : la distance cumulée des participants désignera l’équipe gagnante."}
                </p>
              </>
            )}

            {resource.status === "ready" && resource.error !== null && (
              <div className="sq-team-error" role="alert">
                <p>Impossible d’actualiser les duels.</p>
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
      </div>

      {!opened && duels && duels.length > 0 && (
        <DuelList
          duels={duels}
          now={now}
          currentTeamId={team.id}
          onOpen={openDuel}
          registerOpenButton={registerOpenButton}
          // Un duel proposé se déplie dans sa carte : on y répond sans quitter la liste.
          renderExpanded={(duel) => (
            <DuelDetail
              key={duel.id}
              duelId={duel.id}
              opponentName={duel.opponent.name}
              team={team}
              active={active}
              now={now}
              embedded
              teamBusy={inDuel}
              sentProposalTo={sentProposalTo}
              onDuelChanged={reload}
              onTeamChanged={onTeamChanged}
            />
          )}
        />
      )}
    </section>
  );
}
