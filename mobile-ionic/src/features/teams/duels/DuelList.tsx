import { IonIcon } from "@ionic/react";
import { chevronDownOutline } from "ionicons/icons";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isOpenDuelStatus, type DuelDto } from "../../../services/teamsDto";
import { teamSportLabel } from "../teamFormat";
import TeamAvatar from "../TeamAvatar";
import TeamProfileLink from "../TeamProfileLink";
import {
  duelCardAction,
  duelCardMoment,
  duelPersonalNote,
  duelResultLabel,
  duelStatusLabel,
  duelStatusTone,
  formatDuelFormat,
  formatDuelScores,
  hasDuelScores,
} from "./duelFormat";

export interface DuelListProps {
  /** Duels dans l'ordre de l'API : les ouverts, puis les terminés, du plus récent au plus ancien. */
  duels: DuelDto[];
  now: number;
  /** Mon équipe actuelle : un duel d'une ancienne équipe le précise. */
  currentTeamId: string;
  onOpen: (duel: DuelDto) => void;
  /** Bouton « Voir le duel » de chaque carte, pour y rendre le focus au retour du détail. */
  registerOpenButton: (
    duelId: string,
    button: HTMLButtonElement | null,
  ) => void;
  /**
   * Contenu déplié sous la carte d'un duel proposé (réponse, annulation) : la carte s'ouvre
   * sur place au lieu de remplacer la liste par le détail.
   */
  renderExpanded?: (duel: DuelDto) => ReactNode;
}

/** Durée du dépliage, alignée sur la transition `.sq-duel-card-more`. */
const EXPAND_MS = 320;

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Zone dépliable : montée à l'ouverture puis déroulée (`grid-template-rows` 0fr → 1fr,
 * ease-in-out), enroulée puis démontée à la fermeture. Sans animation si l'utilisateur
 * les réduit.
 */
function CardExpansion({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      // Une image à 0fr d'abord, pour que la transition parte du repli.
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = window.setTimeout(
      () => setMounted(false),
      prefersReducedMotion() ? 0 : EXPAND_MS,
    );
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <div id={id} className="sq-duel-card-more" data-open={shown || undefined}>
      <div className="sq-duel-card-more-inner">{mounted && children}</div>
    </div>
  );
}

interface DuelCardProps {
  duel: DuelDto;
  now: number;
  currentTeamId: string;
  onOpen: (duel: DuelDto) => void;
  registerOpenButton: (
    duelId: string,
    button: HTMLButtonElement | null,
  ) => void;
  /** Contenu déplié ; absent, le bouton ouvre le détail. */
  expansion: ReactNode | null;
  expanded: boolean;
  onToggle: () => void;
}

/** Carte d'un duel : adversaire, statut, échéance, totaux et ce que j'ai à faire. */
function DuelCard({
  duel,
  now,
  currentTeamId,
  onOpen,
  registerOpenButton,
  expansion,
  expanded,
  onToggle,
}: DuelCardProps) {
  const moreId = useId();
  const cardRef = useRef<HTMLLIElement>(null);
  const tone = duelStatusTone(duel.status);
  const scores = hasDuelScores(duel)
    ? formatDuelScores(duel.myTeam.distanceMeters, duel.opponent.distanceMeters)
    : null;
  const result = duelResultLabel(duel);
  const action = duelCardAction(duel);
  const actionExpected = action !== "Voir le duel";
  const note = duelPersonalNote(duel);
  const formerTeam = duel.myTeam.id !== currentTeamId;
  const moment = duelCardMoment(duel, now);
  const expandable = expansion !== null;

  // Dépliée, la carte remonte en haut de l'écran pour montrer la suite, focus inchangé.
  // Repliée depuis le bas, elle garde son bouton (remonté) à l'écran.
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    const folded = wasExpanded.current && !expanded;
    wasExpanded.current = expanded;
    if (!expanded && !folded) return;
    cardRef.current?.scrollIntoView?.({
      block: expanded ? "start" : "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [expanded]);

  return (
    <li
      ref={cardRef}
      className={`sq-duel-card is-${tone}${expanded ? " is-expanded" : ""}`}
    >
      <div className="sq-duel-card-top">
        <div className="sq-duel-card-intro">
          {/* Statut collé au titre, comme dans le détail : le logo reste seul à droite. */}
          <div className="sq-duel-card-head">
            <p className="sq-duel-card-title">
              Contre{" "}
              <TeamProfileLink
                teamId={duel.opponent.id}
                label={`Profil de l’équipe ${duel.opponent.name}`}
              >
                {duel.opponent.name}
              </TeamProfileLink>
            </p>
            <span className={`sq-duel-badge is-${tone}`}>
              {duelStatusLabel(duel.status)}
            </span>
          </div>
          <div className="sq-duel-card-meta-group">
            <p className="sq-duel-card-meta">
              {teamSportLabel(duel.sport)} ·{" "}
              {formatDuelFormat(duel.participantCount)}
            </p>
            {formerTeam && (
              <p className="sq-duel-card-meta">
                Avec ton ancienne équipe {duel.myTeam.name}
              </p>
            )}
          </div>
        </div>
        {/* Logo de l'adversaire à droite : distingue les demandes reçues de plusieurs équipes. */}
        <TeamAvatar
          teamId={duel.opponent.id}
          username={duel.opponent.name}
          avatarUrl={duel.opponent.avatarUrl ?? null}
          className="sq-duel-card-avatar"
        />
      </div>
      {(scores || result) && (
        <div className="sq-duel-card-outcome">
          {scores && (
            <p className="sq-duel-card-score">
              <span>
                {duel.myTeam.name} <strong>{scores.mine}</strong>
              </span>
              <span>
                {duel.opponent.name} <strong>{scores.theirs}</strong>
              </span>
            </p>
          )}
          {result && <p className="sq-duel-card-result">{result}</p>}
        </div>
      )}
      {/* Libellé au-dessus, date dessous, délai sous la date. Dépliée, la carte le laisse
          aux étapes du duel, qui affichent déjà cette échéance. */}
      {!expanded && (
        <p className="sq-duel-card-when">
          <span className="sq-duel-card-when-label">{moment.label}</span>{" "}
          <span className="sq-duel-card-when-value">{moment.value}</span>
          {moment.remaining && (
            <>
              {" "}
              <span className="sq-duel-card-when-rel">{moment.remaining}</span>
            </>
          )}
        </p>
      )}
      <div className="sq-duel-card-foot">
        {note && <p className="sq-duel-card-line">{note}</p>}
        {/* Un seul bouton, qu'il déplie ou ouvre le détail : il garde le focus au repli.
            Dépliée, la carte le montre en bas, sous la suite (`order` en CSS) : le DOM ne
            bouge pas, le focus reste dessus et le bouton précède toujours ce qu'il contrôle. */}
        <button
          ref={(button) => registerOpenButton(duel.id, button)}
          type="button"
          className={`${actionExpected && !expanded ? "sq-button-primary" : "sq-button-secondary"} sq-team-button sq-duel-card-open${expandable ? " sq-duel-card-toggle" : ""}`}
          aria-label={`${expanded ? "Replier" : action} contre ${duel.opponent.name}`}
          aria-expanded={expandable ? expanded : undefined}
          aria-controls={expandable ? moreId : undefined}
          onClick={() => (expandable ? onToggle() : onOpen(duel))}
        >
          {expanded ? "Replier" : action}
          {expandable && (
            <IonIcon icon={chevronDownOutline} aria-hidden="true" />
          )}
        </button>
      </div>
      {expandable && (
        <CardExpansion id={moreId} open={expanded}>
          {expansion}
        </CardExpansion>
      )}
    </li>
  );
}

/**
 * Duels de mon équipe et ceux où je participe : en cours et à venir (« Demandes de duels »
 * tant qu'aucun n'est accepté), puis terminés.
 */
export default function DuelList({
  duels,
  now,
  currentTeamId,
  onOpen,
  registerOpenButton,
  renderExpanded,
}: DuelListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const openTitleId = useId();
  const finishedTitleId = useId();
  const open = duels.filter((duel) => isOpenDuelStatus(duel.status));
  const finished = duels.filter((duel) => !isOpenDuelStatus(duel.status));
  // Tant qu'aucun duel n'est accepté, les duels ouverts ne sont que des demandes.
  const openTitle = open.every((duel) => duel.status === "proposed")
    ? "Demandes de duels"
    : "En cours et à venir";

  const renderCards = (group: DuelDto[]) =>
    group.map((duel) => (
      <DuelCard
        key={duel.id}
        duel={duel}
        now={now}
        currentTeamId={currentTeamId}
        onOpen={onOpen}
        registerOpenButton={registerOpenButton}
        // Une carte dépliée le reste après la réponse, pour en lire l'issue.
        expansion={
          renderExpanded &&
          (duel.status === "proposed" || expandedId === duel.id)
            ? renderExpanded(duel)
            : null
        }
        expanded={expandedId === duel.id}
        onToggle={() =>
          setExpandedId((current) => (current === duel.id ? null : duel.id))
        }
      />
    ));

  return (
    <div className="sq-duel-groups">
      {open.length > 0 && (
        <div className="sq-duel-group">
          <h3 id={openTitleId} className="sq-team-subtitle">
            {openTitle}
          </h3>
          <ul
            className="sq-duel-list"
            role="list"
            aria-labelledby={openTitleId}
          >
            {renderCards(open)}
          </ul>
        </div>
      )}
      {finished.length > 0 && (
        <div className="sq-duel-group">
          <h3 id={finishedTitleId} className="sq-team-subtitle">
            Terminés
          </h3>
          <ul
            className="sq-duel-list"
            role="list"
            aria-labelledby={finishedTitleId}
          >
            {renderCards(finished)}
          </ul>
        </div>
      )}
    </div>
  );
}
