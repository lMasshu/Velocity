import { useCallback } from "react";
import { apiClient } from "../../../services/apiClient";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import {
  useTeamResource,
  type TeamResourceControls,
} from "../../teams/useTeamResource";

/**
 * Amis réciproques que je peux réunir dans un groupe (`GET /api/friends/mutual`), par
 * pseudo. Lus seulement pendant que l'écran est affiché (`active`), relus à chaque retour
 * sur l'écran et à chaque `reload()` ; une liste reçue reste affichée pendant une relecture.
 */
export function useMutualFriends(
  active: boolean,
): TeamResourceControls<TeamPlayerDto[]> {
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getMutualFriends(signal),
    [],
  );
  return useTeamResource(load, active);
}
