/*
 * Adresses de la messagerie de groupe.
 *
 * L'onglet Groupes de l'écran Messages se lit dans le paramètre « onglet » : la page reste
 * « /messages », que la notification d'arrivée des messages reconnaît comme une lecture, et
 * le retour d'une discussion 1 à 1 (« /messages ») retrouve l'onglet Conversations. Le
 * contexte « boite=accueil » suit chaque lien de groupe, pour que les retours successifs
 * ramènent à l'accueil comme depuis une conversation.
 */

export type MessagesTab = "conversations" | "groups";

export const MESSAGES_PATH = "/messages";
/** Déclarée avant `GROUP_CHAT_ROUTE` dans le routeur : « nouveau » n'est pas un groupe. */
export const NEW_GROUP_CHAT_ROUTE = "/messages/groupes/nouveau";
export const GROUP_CHAT_ROUTE = "/messages/groupes/:groupId";
export const GROUP_CHAT_INFO_ROUTE = "/messages/groupes/:groupId/infos";

const TAB_PARAM = "onglet";
const GROUPS_TAB = "groupes";
const INBOX_PARAM = "boite";
const HOME_INBOX = "accueil";

type QueryParam = [name: string, value: string];

function withQuery(path: string, params: QueryParam[]): string {
  const query = new URLSearchParams(params).toString();
  return query ? `${path}?${query}` : path;
}

function homeContext(fromHome: boolean): QueryParam[] {
  return fromHome ? [[INBOX_PARAM, HOME_INBOX]] : [];
}

/** Messagerie ouverte depuis l'accueil ou le profil personnel (« ?boite=accueil »). */
export function isFromHome(search: string): boolean {
  return new URLSearchParams(search).get(INBOX_PARAM) === HOME_INBOX;
}

/** Onglet demandé par l'adresse de Messages ; Conversations sans paramètre ou inconnu. */
export function messagesTabFromSearch(search: string): MessagesTab {
  return new URLSearchParams(search).get(TAB_PARAM) === GROUPS_TAB
    ? "groups"
    : "conversations";
}

/** Écran Messages sur un onglet : « /messages », « /messages?onglet=groupes&boite=accueil ». */
export function messagesPath(tab: MessagesTab, fromHome: boolean): string {
  const tabParam: QueryParam[] =
    tab === "groups" ? [[TAB_PARAM, GROUPS_TAB]] : [];
  return withQuery(MESSAGES_PATH, [...tabParam, ...homeContext(fromHome)]);
}

/**
 * Nouveau message, ouvert depuis un onglet de Messages : la flèche de retour y ramène
 * (« ?onglet=groupes » depuis Groupes).
 */
export function newGroupChatPath(
  fromHome: boolean,
  fromTab: MessagesTab,
): string {
  const tabParam: QueryParam[] =
    fromTab === "groups" ? [[TAB_PARAM, GROUPS_TAB]] : [];
  return withQuery(NEW_GROUP_CHAT_ROUTE, [
    ...tabParam,
    ...homeContext(fromHome),
  ]);
}

/** Conversation privée avec un ami, servie sous /amis comme depuis la boîte de réception. */
export function privateConversationPath(
  peerId: string,
  fromHome: boolean,
): string {
  return withQuery(
    `/amis/${encodeURIComponent(peerId)}/messages`,
    homeContext(fromHome),
  );
}

/** Discussion d'un groupe. L'identifiant est encodé : il ne peut pas sortir du chemin. */
export function groupChatPath(groupId: string, fromHome: boolean): string {
  return withQuery(
    `/messages/groupes/${encodeURIComponent(groupId)}`,
    homeContext(fromHome),
  );
}

/** Informations d'un groupe (nom, membres, ajout, départ). */
export function groupChatInfoPath(groupId: string, fromHome: boolean): string {
  return withQuery(
    `/messages/groupes/${encodeURIComponent(groupId)}/infos`,
    homeContext(fromHome),
  );
}
