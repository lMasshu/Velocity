export function cheminMessagerie(depuis: string): string {
  const page = depuis.replace(/\/$/, "");
  return page === "/accueil" || page === "/profil"
    ? "/messages?boite=accueil"
    : "/messages";
}

/**
 * Page de la messagerie servie sous /amis : conversation ouverte depuis la boîte de
 * réception ou une notification, et profil consulté depuis cette conversation.
 * Une discussion lancée depuis un profil (`retour=profil`) appartient à l'onglet Amis.
 */
export function estPageDeMessagerie(href: string): boolean {
  const [chemin, recherche = ""] = href.split("?");
  const retour = new URLSearchParams(recherche).get("retour");
  if (/^\/amis\/[^/]+\/messages\/?$/.test(chemin)) return retour !== "profil";
  return /^\/amis\/[^/]+\/?$/.test(chemin) && retour === "discussion";
}
