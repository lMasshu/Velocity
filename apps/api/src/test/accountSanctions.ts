/**
 * Les quatre états de modération vérifiés pour chaque liste et chaque accès direct.
 * Un compte banni, suspendu jusqu'à demain ou sans date de fin est masqué des autres
 * joueurs ; une suspension échue (hier) le laisse visible.
 */
export const SANCTION_KEYS = ['banni', 'demain', 'echue', 'sans_fin'] as const;
export type SanctionKey = (typeof SANCTION_KEYS)[number];

/** Cas masqués aux autres joueurs : tous sauf la suspension échue. */
export const HIDDEN_SANCTIONS: readonly SanctionKey[] = ['banni', 'demain', 'sans_fin'];

export interface Sanction {
  status: 'banned' | 'suspended';
  suspendedUntil: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** État de modération d'un cas. Un jour de marge : l'horloge de la base peut différer de celle de Node. */
export function sanctionFor(key: SanctionKey, now: number = Date.now()): Sanction {
  switch (key) {
    case 'banni':
      return { status: 'banned', suspendedUntil: null };
    case 'demain':
      return { status: 'suspended', suspendedUntil: new Date(now + DAY_MS) };
    case 'echue':
      return { status: 'suspended', suspendedUntil: new Date(now - DAY_MS) };
    case 'sans_fin':
      return { status: 'suspended', suspendedUntil: null };
  }
}

/**
 * Crée un compte par cas, l'un après l'autre, dans l'ordre alphabétique des clés. Nommés
 * `prefixe_cle`, « banni » et « demain » passent avant « echue » dans un tri par pseudo :
 * une limite de 1 vérifie alors que le filtre s'applique avant la limite.
 */
export async function accountsBySanction<T>(
  create: (key: SanctionKey) => Promise<T>,
): Promise<Record<SanctionKey, T>> {
  return {
    banni: await create('banni'),
    demain: await create('demain'),
    echue: await create('echue'),
    sans_fin: await create('sans_fin'),
  };
}
