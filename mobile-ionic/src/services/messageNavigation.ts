export function cheminMessagerie(depuis: string): string {
  const page = depuis.replace(/\/$/, "");
  return page === "/accueil" || page === "/profil"
    ? "/messages?boite=accueil"
    : "/messages";
}
