/**
 * Régions métropolitaines des défis collectifs régionaux (#168). Le code de cycle d'un défi
 * régional est le code INSEE de sa région ; le nom est le nom officiel, en typographie
 * française. La liste suit `raidRegionGeometries` (vérifié par son test).
 */
export interface Region {
  code: string;
  name: string;
}

export const regions: readonly Region[] = [
  { code: '11', name: 'Île-de-France' },
  { code: '24', name: 'Centre-Val de Loire' },
  { code: '27', name: 'Bourgogne-Franche-Comté' },
  { code: '28', name: 'Normandie' },
  { code: '32', name: 'Hauts-de-France' },
  { code: '44', name: 'Grand Est' },
  { code: '52', name: 'Pays de la Loire' },
  { code: '53', name: 'Bretagne' },
  { code: '75', name: 'Nouvelle-Aquitaine' },
  { code: '76', name: 'Occitanie' },
  { code: '84', name: 'Auvergne-Rhône-Alpes' },
  { code: '93', name: 'Provence-Alpes-Côte d’Azur' },
  { code: '94', name: 'Corse' },
];
