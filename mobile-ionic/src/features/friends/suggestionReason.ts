import {
  locationOutline,
  peopleOutline,
  personAddOutline,
} from "ionicons/icons";
import type { SuggestedPlayerDto } from "../../services/apiClient";

export interface SuggestionReasonView {
  /** Texte de la pastille, sous le pseudo. */
  label: string;
  /** Icône ionicons décorative de la pastille. */
  icon: string;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count > 1 ? "s" : ""}`;
}

/** Pourquoi ce joueur m'est suggéré, en une ligne courte. */
export function suggestionReason(
  suggestion: SuggestedPlayerDto,
): SuggestionReasonView {
  switch (suggestion.reason) {
    case "follows-you":
      return { label: "Te suit", icon: personAddOutline };
    case "main-zone":
      return {
        label: `Court dans ta ville · ${plural(suggestion.activityCount, "sortie")}`,
        icon: locationOutline,
      };
    case "last-zone":
      return {
        label: `Près de ta dernière sortie · ${plural(suggestion.activityCount, "sortie")}`,
        icon: locationOutline,
      };
    case "mutual-friends": {
      const others = suggestion.mutualCount - 1;
      return {
        label:
          others > 0
            ? `Suivi par ${suggestion.viaUsername} et ${plural(others, "autre")}`
            : `Suivi par ${suggestion.viaUsername}`,
        icon: peopleOutline,
      };
    }
  }
}
