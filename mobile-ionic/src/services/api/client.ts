import { DuelsApi } from "./duels";

/**
 * Client HTTP pour communiquer avec l'API REST Fastify de Velocity.
 * Le jeton de session est fourni par `AuthProvider` via `setAuthToken`.
 *
 * Les méthodes sont réparties par domaine dans les fichiers de `services/api/`,
 * chaînés par héritage (`HttpClient` → `AuthApi` → … → `DuelsApi`) : une instance
 * unique porte toutes les méthodes, ce qui garde `vi.spyOn(apiClient, "…")` valide.
 */
export class ApiClient extends DuelsApi {}

export const apiClient = new ApiClient();
