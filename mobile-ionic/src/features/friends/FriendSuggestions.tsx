import { IonButton, IonIcon } from "@ionic/react";
import {
  navigateOutline,
  personAddOutline,
  searchOutline,
} from "ionicons/icons";
import { Link } from "react-router-dom";
import {
  recordEntryPath,
  useWorkoutInProgress,
} from "../../hooks/useWorkoutInProgress";
import type {
  FriendSuggestionsDto,
  SuggestedPlayerDto,
} from "../../services/apiClient";
import { suggestionReason } from "./suggestionReason";
import { practicedSportDisplay } from "../../services/practicedSports";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import PlayerAvatar from "../../components/PlayerAvatar";
import ScrollRail from "../../components/ScrollRail";
import "./FriendSuggestions.css";

/** Cartes fantômes affichées pendant le chargement. */
const SKELETON_CARDS = 3;

interface FriendSuggestionsProps {
  /** `null` pendant le chargement. */
  data: FriendSuggestionsDto | null;
  failed: boolean;
  /** Joueurs dont le suivi est en cours d'envoi. */
  pending: ReadonlySet<string>;
  onFollow: (player: SuggestedPlayerDto) => void;
  onRetry: () => void;
  /** Place le curseur dans la recherche de pseudo. */
  onSearch: () => void;
}

interface SuggestionCardProps {
  suggestion: SuggestedPlayerDto;
  pending: boolean;
  onFollow: () => void;
}

/** Carte d'un joueur suggéré : profil, raison de la suggestion et bouton Suivre. */
const SuggestionCard: React.FC<SuggestionCardProps> = ({
  suggestion,
  pending,
  onFollow,
}) => {
  const reason = suggestionReason(suggestion);
  const sport = practicedSportDisplay(suggestion.practicedSport);

  return (
    <article
      className="friend-suggestion"
      role="listitem"
      aria-label={suggestion.username}
    >
      <Link
        className="friend-suggestion-profile friends-profile-link"
        to={`/amis/${encodeURIComponent(suggestion.id)}`}
        aria-label={`Voir le profil de ${suggestion.username}`}
      >
        <span className="friend-suggestion-avatar-wrap">
          <PlayerAvatar
            username={suggestion.username}
            avatarUrl={suggestion.avatarUrl}
            frame={suggestion.equippedFrame}
            className="friend-suggestion-avatar"
          />
          <span className="friend-suggestion-level">
            Niv. {suggestion.level}
          </span>
        </span>
        <span className="friends-username friend-suggestion-name">
          {suggestion.username}
        </span>
      </Link>

      {sport && (
        <p className="friend-suggestion-sport">
          <IonIcon icon={sport.icon} aria-hidden="true" />
          <span className="sq-visually-hidden">Sport pratiqué : </span>
          <span className="friend-suggestion-sport-label">{sport.label}</span>
        </p>
      )}

      <p className="friend-suggestion-reason">
        <IonIcon icon={reason.icon} aria-hidden="true" />
        <span>{reason.label}</span>
      </p>

      <IonButton
        size="small"
        expand="block"
        className="friends-follow-btn friend-suggestion-follow"
        disabled={pending}
        aria-label={`Suivre ${suggestion.username}`}
        onClick={onFollow}
      >
        Suivre
      </IonButton>
    </article>
  );
};

/** Squelette aux dimensions des vraies cartes : la page ne saute pas à l'arrivée des données. */
const SuggestionsSkeleton: React.FC = () => (
  <div className="friend-suggestion-rail" role="status">
    <span className="sq-visually-hidden">Chargement des suggestions…</span>
    {Array.from({ length: SKELETON_CARDS }, (_, index) => (
      <div
        key={index}
        className="friend-suggestion friend-suggestion-skeleton"
        aria-hidden="true"
      >
        <span className="sq-skeleton friend-suggestion-skeleton-avatar" />
        <span className="sq-skeleton friend-suggestion-skeleton-line" />
        <span className="sq-skeleton friend-suggestion-skeleton-line is-short" />
        <span className="sq-skeleton friend-suggestion-skeleton-button" />
      </div>
    ))}
  </div>
);

interface EmptySuggestionsProps {
  hasGpsActivity: boolean;
  onSearch: () => void;
}

/** Aucune suggestion : explique la vraie raison et propose une action pour en sortir. */
const EmptySuggestions: React.FC<EmptySuggestionsProps> = ({
  hasGpsActivity,
  onSearch,
}) => {
  const recordPath = recordEntryPath(useWorkoutInProgress());

  return (
    <div className="friends-empty-card friend-suggestion-empty">
      <span className="friend-suggestion-empty-icon" aria-hidden="true">
        <IonIcon icon={hasGpsActivity ? searchOutline : navigateOutline} />
      </span>
      {hasGpsActivity ? (
        <>
          <p className="friend-suggestion-empty-title">
            Pas de nouvelle suggestion
          </p>
          <p className="friends-empty">
            Personne de nouveau à te proposer pour le moment. Cherche un pseudo
            pour retrouver quelqu’un.
          </p>
          <button
            type="button"
            className="sq-button-primary friend-suggestion-empty-action"
            onClick={onSearch}
          >
            Chercher un pseudo
          </button>
        </>
      ) : (
        <>
          <p className="friend-suggestion-empty-title">
            Trouve des membres près de toi
          </p>
          <p className="friends-empty">
            Enregistre une sortie GPS pour découvrir les coureurs de ta ville.
          </p>
          <Link
            className="sq-button-primary friend-suggestion-empty-action"
            to={recordPath}
          >
            Enregistrer une sortie
          </Link>
        </>
      )}
    </div>
  );
};

/** Section « Suggestions pour toi » de l'onglet Communauté. */
const FriendSuggestions: React.FC<FriendSuggestionsProps> = ({
  data,
  failed,
  pending,
  onFollow,
  onRetry,
  onSearch,
}) => (
  <section
    className="friends-list-section"
    aria-labelledby="friends-suggestions-title"
  >
    <FriendsSectionHeading
      id="friends-suggestions-title"
      icon={personAddOutline}
      title="Suggestions pour toi"
      subtitle="D’après tes abonnés, tes sorties et tes amis"
    />

    {failed ? (
      <div className="friends-empty-card">
        <p className="friends-error" role="alert">
          Impossible de charger les suggestions.
        </p>
        <button
          type="button"
          className="sq-button-primary friend-suggestion-empty-action"
          onClick={onRetry}
        >
          Réessayer
        </button>
      </div>
    ) : data === null ? (
      <SuggestionsSkeleton />
    ) : data.suggestions.length === 0 ? (
      <EmptySuggestions
        hasGpsActivity={data.hasGpsActivity}
        onSearch={onSearch}
      />
    ) : (
      <>
        <ScrollRail
          className="friend-suggestion-rail"
          role="list"
          aria-label="Suggestions"
        >
          {data.suggestions.map((suggestion) => (
            <SuggestionCard
              key={suggestion.id}
              suggestion={suggestion}
              pending={pending.has(suggestion.id)}
              onFollow={() => onFollow(suggestion)}
            />
          ))}
        </ScrollRail>
        {!data.hasGpsActivity && (
          <p className="friends-members-hint">
            Enregistre une sortie GPS pour voir aussi les coureurs près de chez
            toi.
          </p>
        )}
      </>
    )}
  </section>
);

export default FriendSuggestions;
