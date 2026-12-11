import { groupChatInfoPath } from "../features/friends/groupChats/groupChatPaths";
import { isGroupChatId } from "./groupChatsDto";

export function cheminMessagerie(depuis: string): string {
  const page = depuis.replace(/\/$/, "");
  return page === "/accueil" || page === "/profil"
    ? "/messages?boite=accueil"
    : "/messages";
}

/** Valeur de « retour » d'un profil ouvert depuis les infos d'un groupe. */
const RETOUR_GROUPE = "groupe";

/**
 * Page de la messagerie servie sous /amis : conversation ouverte depuis la boîte de
 * réception ou une notification, profil consulté depuis cette conversation, et profil d'un
 * membre ouvert depuis les infos d'un groupe (« retour=groupe »).
 * Une discussion lancée depuis un profil (`retour=profil`) appartient à l'onglet Amis.
 */
export function estPageDeMessagerie(href: string): boolean {
  const [chemin, recherche = ""] = href.split("?");
  const retour = new URLSearchParams(recherche).get("retour");
  if (/^\/amis\/[^/]+\/messages\/?$/.test(chemin)) return retour !== "profil";
  return (
    /^\/amis\/[^/]+\/?$/.test(chemin) &&
    (retour === "discussion" || retour === RETOUR_GROUPE)
  );
}

/**
 * Profil d'un membre ouvert depuis les infos d'un groupe : « ?retour=groupe&groupe=… »
 * ramène à ces infos, et « boite=accueil » suit le contexte de la messagerie.
 */
export function cheminProfilMembreGroupe(
  playerId: string,
  groupId: string,
  depuisAccueil: boolean,
): string {
  const params = new URLSearchParams({
    retour: RETOUR_GROUPE,
    groupe: groupId,
  });
  if (depuisAccueil) params.set("boite", "accueil");
  return `/amis/${encodeURIComponent(playerId)}?${params}`;
}

/**
 * Infos du groupe d'où vient un profil, contexte de l'accueil compris ; `null` sans ce
 * contexte ou pour un identifiant de groupe mal formé, qui ne sert jamais à bâtir un chemin.
 */
export function cheminRetourInfosGroupe(recherche: string): string | null {
  const params = new URLSearchParams(recherche);
  const groupId = params.get("groupe");
  if (params.get("retour") !== RETOUR_GROUPE || !isGroupChatId(groupId)) {
    return null;
  }
  return groupChatInfoPath(groupId, params.get("boite") === "accueil");
}

/**
 * Pages de lecture, où l'arrivée d'un message ne déclenche pas d'avis : la boîte de
 * réception, une conversation 1 à 1, la discussion d'un groupe. La création d'un groupe et
 * ses infos n'en sont pas.
 */
export function estLectureDeMessages(chemin: string): boolean {
  if (chemin === "/messages" || /^\/amis\/[^/]+\/messages\/?$/.test(chemin)) {
    return true;
  }
  const groupe = /^\/messages\/groupes\/([^/]+)\/?$/.exec(chemin);
  return groupe !== null && isGroupChatId(groupe[1]);
}
