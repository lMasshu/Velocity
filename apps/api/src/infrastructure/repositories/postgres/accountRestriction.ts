/**
 * Comptes sanctionnés par la modération, côté SQL : miroir de `activeAccountRestriction`
 * (core/entities/player.ts). Un compte banni, ou suspendu sans date de fin ou jusqu'à une
 * date future, disparaît de tout ce que voient les autres joueurs. Rien n'est supprimé :
 * une fois la suspension levée ou échue, il réapparaît avec ses suivis, ses notifications
 * et ses messages.
 *
 * Une suspension échue garde `account_status = 'suspended'` : ne jamais filtrer sur
 * `account_status = 'active'` seul. `now()` est l'heure de début de la transaction
 * PostgreSQL : à l'échéance exacte, elle peut différer de quelques secondes de l'horloge Node.
 *
 * `alias` est recopié tel quel dans la requête : ce doit toujours être un alias SQL écrit
 * en dur dans le code (`p`, `peer`…), jamais une donnée reçue d'un client.
 */

const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/;

function checkedAlias(alias: string): string {
  if (!SQL_ALIAS.test(alias)) throw new Error(`Alias SQL invalide : ${alias}`);
  return alias;
}

/** Vrai quand le joueur `alias` est visible des autres : actif, ou suspendu jusqu'à une date passée. */
export function visibleAccountSql(alias: string): string {
  const player = checkedAlias(alias);
  return `(${player}.account_status = 'active'
           OR (${player}.account_status = 'suspended'
               AND ${player}.suspended_until IS NOT NULL
               AND ${player}.suspended_until <= now()))`;
}

/**
 * Négation exacte de {@link visibleAccountSql} (le statut n'est jamais NULL). La condition
 * `account_status <> 'active'` est écrite en toutes lettres pour que PostgreSQL puisse lire
 * l'index partiel `players_account_status_idx` : un compteur retranche ainsi les rares
 * comptes restreints sans relire la fiche de chaque joueur compté.
 */
export function restrictedAccountSql(alias: string): string {
  const player = checkedAlias(alias);
  return `(${player}.account_status <> 'active'
           AND (${player}.account_status = 'banned'
                OR ${player}.suspended_until IS NULL
                OR ${player}.suspended_until > now()))`;
}
