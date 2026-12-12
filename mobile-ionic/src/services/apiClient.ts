/**
 * Point d'entrée historique du client HTTP : le code est réparti par domaine dans
 * `services/api/`. Ce fichier ne fait que le ré-exporter, pour que les imports
 * existants (`from "../services/apiClient"`) restent valables.
 */
export * from "./api/http";
export * from "./api/auth";
export * from "./api/players";
export * from "./api/privacy";
export * from "./api/strava";
export * from "./api/achievements";
export * from "./api/rewards";
export * from "./api/quests";
export * from "./api/coach";
export * from "./api/activities";
export * from "./api/routes";
export * from "./api/raids";
export * from "./api/friends";
export * from "./api/friendActivity";
export * from "./api/messages";
export * from "./api/notifications";
export * from "./api/teams";
export * from "./api/duels";
export * from "./api/groupChats";
export * from "./api/client";
