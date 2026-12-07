import type { AchievementRepository } from '../ports/achievementRepository.js';

type Sport = 'run' | 'walk' | 'bike' | 'trail' | 'mtb' | 'hike' | 'swim' | 'cross-country-ski';
type QuestDifficulty = 'easy' | 'medium' | 'hard';
type SportMetric = 'longest' | 'distance' | 'elevation' | 'highestClimb' | 'duration' | 'days' | 'walks3k'
  | 'fastRides15k' | 'fastRides20k' | 'fastRides'
  | 'trailClimbs8k' | 'trailClimbs12k' | 'trailClimbs'
  | 'mtbClimbs15k' | 'mtbClimbs20k' | 'mtbClimbs'
  | 'earlyRuns' | 'eveningWalks';

export interface AchievementFacts {
  activityCount: number;
  longestRunMeters: number;
  questsCompleted?: number;
  questsByDifficulty?: Partial<Record<QuestDifficulty, number>>;
  questStreak?: number;
  hasAppliedRaidDamage: boolean;
  sports?: Partial<Record<Sport, Record<SportMetric, number>>>;
  sportsInMonth?: number;
  distinctSports?: number;
  consecutiveWeeks?: number;
}

/** De la plus rare à la plus commune. */
export const RARITIES = ['legendary', 'epic', 'rare', 'uncommon', 'common'] as const;
export type Rarity = (typeof RARITIES)[number];
type Unit = 'count' | 'meters' | 'elevation' | 'seconds' | 'days' | 'weeks' | 'sports' | 'activities';
type Definition = {
  id: string; name: string; description: string; target: number; xpReward: number;
  rarity?: Rarity; unit?: Unit; familyId?: string;
} & (
  { metric: keyof Omit<AchievementFacts, 'sports' | 'questsByDifficulty'> } |
  { metric: SportMetric; sport: Sport } |
  { metric: 'questsByDifficulty'; difficulty: QuestDifficulty }
);

const rewards: Record<Rarity, number> = { common: 100, uncommon: 150, rare: 200, epic: 250, legendary: 350 };

function sportTrophy(
  sport: Sport, metric: SportMetric, id: string, name: string, target: number, rarity: Rarity,
  description: string, unit: Unit, familyId?: string,
): Definition {
  return { sport, metric, id, name, target, rarity, description, unit, familyId, xpReward: rewards[rarity] };
}

const distance = (id: string, name: string, target: number, rarity: Rarity, xpReward: number) => ({
  id, name, target, rarity, xpReward, familyId: 'run-distance',
  description: 'Atteindre cette distance en une seule course à pied.',
  unit: 'meters', metric: 'longestRunMeters',
} as const);

export const achievements: readonly Definition[] = [
  { id: 'first-activity', name: 'Premier pas', description: 'Enregistrer une activité.', target: 1, xpReward: 50, metric: 'activityCount' },
  { id: 'ten-activities', name: 'Régulier', description: 'Accumuler des activités enregistrées.', target: 10, xpReward: 100, metric: 'activityCount', familyId: 'activity-count', rarity: 'common', unit: 'activities' },
  { id: 'twenty-five-activities', name: 'Assidu', description: 'Accumuler des activités enregistrées.', target: 25, xpReward: 150, metric: 'activityCount', familyId: 'activity-count', rarity: 'uncommon', unit: 'activities' },
  { id: 'fifty-activities', name: 'Infatigable', description: 'Accumuler des activités enregistrées.', target: 50, xpReward: 250, metric: 'activityCount', familyId: 'activity-count', rarity: 'epic', unit: 'activities' },
  distance('first-run-5k', '5 km', 5000, 'common', 100),
  distance('first-run-10k', '10 km', 10000, 'uncommon', 150),
  { ...distance('first-run-half-marathon', 'Semi-marathonien', 21100, 'epic', 250),
    description: 'Courir 21,1 km en une seule sortie.' },
  distance('first-run-30k', '30 km', 30000, 'epic', 250),
  distance('first-run-marathon', 'Marathon', 42195, 'legendary', 350),
  { id: 'first-quest', name: 'Premier défi du jour', description: 'Terminer un défi du jour.', target: 1, xpReward: 100, metric: 'questsCompleted', familyId: 'quest-count', rarity: 'common', unit: 'count' },
  { id: 'quests-10', name: '10 défis du jour réussis', description: 'Terminer 10 défis du jour.', target: 10, xpReward: 150, metric: 'questsCompleted', familyId: 'quest-count', rarity: 'uncommon', unit: 'count' },
  { id: 'quests-25', name: '25 défis du jour réussis', description: 'Terminer 25 défis du jour.', target: 25, xpReward: 200, metric: 'questsCompleted', familyId: 'quest-count', rarity: 'rare', unit: 'count' },
  { id: 'quests-50', name: '50 défis du jour réussis', description: 'Terminer 50 défis du jour.', target: 50, xpReward: 250, metric: 'questsCompleted', familyId: 'quest-count', rarity: 'epic', unit: 'count' },
  { id: 'quest-streak-3', name: 'Trois jours de suite', description: 'Terminer un défi du jour trois jours consécutifs.', target: 3, xpReward: 100, metric: 'questStreak', familyId: 'quest-streak', rarity: 'common', unit: 'days' },
  { id: 'quest-streak-7', name: 'Semaine parfaite', description: 'Terminer un défi du jour sept jours consécutifs.', target: 7, xpReward: 200, metric: 'questStreak', familyId: 'quest-streak', rarity: 'rare', unit: 'days' },
  { id: 'quest-streak-14', name: 'Quinzaine sans faute', description: 'Terminer un défi du jour quatorze jours consécutifs.', target: 14, xpReward: 250, metric: 'questStreak', familyId: 'quest-streak', rarity: 'epic', unit: 'days' },
  { id: 'quest-easy-10', name: 'En douceur', description: 'Terminer 10 défis du jour de difficulté Accessible.', target: 10, xpReward: 100, metric: 'questsByDifficulty', difficulty: 'easy', rarity: 'common', unit: 'count' },
  { id: 'quest-medium-10', name: 'Rythme de croisière', description: 'Terminer 10 défis du jour de difficulté Intermédiaire.', target: 10, xpReward: 150, metric: 'questsByDifficulty', difficulty: 'medium', rarity: 'uncommon', unit: 'count' },
  { id: 'quest-hard-5', name: 'Sans filet', description: 'Terminer 5 défis du jour de difficulté Soutenue.', target: 5, xpReward: 100, metric: 'questsByDifficulty', difficulty: 'hard', familyId: 'quest-hard', rarity: 'common', unit: 'count' },
  { id: 'quest-hard-10', name: 'Sensations fortes', description: 'Terminer 10 défis du jour de difficulté Soutenue.', target: 10, xpReward: 200, metric: 'questsByDifficulty', difficulty: 'hard', familyId: 'quest-hard', rarity: 'rare', unit: 'count' },
  { id: 'quest-hard-25', name: 'Increvable', description: 'Terminer 25 défis du jour de difficulté Soutenue.', target: 25, xpReward: 250, metric: 'questsByDifficulty', difficulty: 'hard', familyId: 'quest-hard', rarity: 'epic', unit: 'count' },
  { id: 'first-raid-hit', name: 'Première contribution collective', description: 'Contribuer à la progression d’un défi collectif.', target: 1, xpReward: 100, metric: 'hasAppliedRaidDamage' },
  sportTrophy('run', 'days', 'first-run', 'Première foulée', 1, 'common', 'Enregistrer une première course à pied.', 'count'),
  sportTrophy('run', 'earlyRuns', 'early-run', 'Matinal du bitume', 1, 'rare', 'Terminer une course avant 7 h, heure de Paris.', 'count'),
  sportTrophy('walk', 'walks3k', 'five-walks', 'Promeneur du coin', 5, 'common', 'Enregistrer cinq marches d’au moins 3 km.', 'activities'),
  sportTrophy('walk', 'eveningWalks', 'evening-walk', 'Marche digestive', 1, 'common', 'Terminer une marche de 20 à 40 minutes actives entre 18 h et 22 h, heure de Paris.', 'count'),
  sportTrophy('walk', 'longest', 'walk-10k', 'Grande balade', 10000, 'rare', 'Marcher au moins 10 km en une sortie.', 'meters'),
  sportTrophy('walk', 'distance', 'walk-25k', 'Au fil des pas', 25000, 'common', 'Cumuler 25 km de marche.', 'meters', 'walk-total'),
  sportTrophy('walk', 'distance', 'walk-150k', 'Pas de géant', 150000, 'rare', 'Cumuler 150 km de marche.', 'meters', 'walk-total'),
  sportTrophy('walk', 'distance', 'walk-300k', 'Marcheur au long cours', 300000, 'epic', 'Cumuler 300 km de marche.', 'meters', 'walk-total'),
  sportTrophy('walk', 'distance', 'walk-500k', 'Légende des chemins', 500000, 'legendary', 'Cumuler 500 km de marche.', 'meters', 'walk-total'),
  sportTrophy('walk', 'days', 'walk-7-days', 'Pas réguliers', 7, 'common', 'Marcher sur 7 jours distincts.', 'days', 'walk-days'),
  sportTrophy('walk', 'days', 'walk-15-days', 'Habitué des balades', 15, 'rare', 'Marcher sur 15 jours distincts.', 'days', 'walk-days'),
  sportTrophy('walk', 'days', 'walk-30-days', 'Déambulateur infatigable', 30, 'epic', 'Marcher sur 30 jours distincts.', 'days', 'walk-days'),
  sportTrophy('bike', 'longest', 'bike-15k', 'Mise en selle', 15000, 'common', 'Parcourir 15 km en une sortie vélo.', 'meters', 'bike-distance'),
  sportTrophy('bike', 'longest', 'bike-50k', 'Rouleur du dimanche', 50000, 'rare', 'Parcourir 50 km en une sortie vélo.', 'meters', 'bike-distance'),
  sportTrophy('bike', 'longest', 'bike-100k', 'La grande sortie', 100000, 'epic', 'Parcourir 100 km en une sortie vélo.', 'meters', 'bike-distance'),
  sportTrophy('bike', 'fastRides15k', 'bike-fast-15k', 'Lancé sur la route', 1, 'common', 'Faire au moins 15 km à plus de 22 km/h de moyenne.', 'count', 'bike-speed'),
  sportTrophy('bike', 'fastRides20k', 'bike-fast-20k', 'Dans le sillage', 1, 'uncommon', 'Faire au moins 20 km à plus de 25 km/h de moyenne.', 'count', 'bike-speed'),
  sportTrophy('bike', 'fastRides', 'bike-fast', 'Chasseur de vent', 1, 'rare', 'Faire au moins 25 km à plus de 28 km/h de moyenne.', 'count', 'bike-speed'),
  sportTrophy('bike', 'elevation', 'bike-climb', 'Grimpeur de colline', 1000, 'rare', 'Cumuler 1 000 m de D+ à vélo.', 'elevation'),
  sportTrophy('bike', 'distance', 'bike-total-75k', 'Compteur lancé', 75000, 'common', 'Cumuler 75 km à vélo.', 'meters', 'bike-total'),
  sportTrophy('bike', 'distance', 'bike-500k', 'Kilomètre avalé', 500000, 'rare', 'Cumuler 500 km à vélo.', 'meters', 'bike-total'),
  sportTrophy('bike', 'distance', 'bike-2500k', 'Grand Tour', 2500000, 'legendary', 'Cumuler 2 500 km à vélo.', 'meters', 'bike-total'),
  sportTrophy('trail', 'highestClimb', 'trail-climb-150', 'Première côte', 150, 'common', 'Gravir 150 m de D+ en une sortie trail.', 'elevation', 'trail-largest-climb'),
  sportTrophy('trail', 'highestClimb', 'trail-climb-500', 'Chèvre des montagnes', 500, 'rare', 'Gravir 500 m de D+ en une sortie trail.', 'elevation', 'trail-largest-climb'),
  sportTrophy('trail', 'highestClimb', 'trail-climb-1000', 'Grimpeur des sommets', 1000, 'epic', 'Gravir 1 000 m de D+ en une sortie trail.', 'elevation', 'trail-largest-climb'),
  sportTrophy('trail', 'highestClimb', 'trail-climb-1500', 'Grimpeur infatigable', 1500, 'legendary', 'Gravir 1 500 m de D+ en une sortie trail.', 'elevation', 'trail-largest-climb'),
  sportTrophy('trail', 'trailClimbs8k', 'trail-8k-climb', 'Appuis sûrs', 1, 'common', 'Courir au moins 8 km en trail avec plus de 150 m de D+.', 'count', 'trail-distance-climb'),
  sportTrophy('trail', 'trailClimbs12k', 'trail-12k-climb', 'Pied montagnard', 1, 'uncommon', 'Courir au moins 12 km en trail avec plus de 250 m de D+.', 'count', 'trail-distance-climb'),
  sportTrophy('trail', 'trailClimbs', 'trail-15k-climb', 'Cheville d’acier', 1, 'rare', 'Courir au moins 15 km en trail avec plus de 400 m de D+.', 'count', 'trail-distance-climb'),
  sportTrophy('trail', 'elevation', 'trail-total-climb-750', 'Au pied des cimes', 750, 'common', 'Cumuler 750 m de D+ en trail.', 'elevation', 'trail-total-climb'),
  sportTrophy('trail', 'elevation', 'trail-total-climb-2000', 'Sentiers en pente', 2000, 'rare', 'Cumuler 2 000 m de D+ en trail.', 'elevation', 'trail-total-climb'),
  sportTrophy('trail', 'elevation', 'trail-climb-5000', 'Ascensionniste', 5000, 'epic', 'Cumuler 5 000 m de D+ en trail.', 'elevation', 'trail-total-climb'),
  sportTrophy('trail', 'longest', 'trail-10k', 'Éclaireur des sentiers', 10000, 'common', 'Parcourir 10 km en une sortie trail.', 'meters', 'trail-distance'),
  sportTrophy('trail', 'longest', 'trail-20k', 'Coureur des crêtes', 20000, 'rare', 'Parcourir 20 km en une sortie trail.', 'meters', 'trail-distance'),
  sportTrophy('trail', 'longest', 'trail-30k', 'Ultra-curieux', 30000, 'epic', 'Parcourir 30 km en une sortie trail.', 'meters', 'trail-distance'),
  sportTrophy('trail', 'elevation', 'trail-climb-25000', 'Endurance en montée', 25000, 'legendary', 'Cumuler 25 000 m de D+ en trail.', 'elevation', 'trail-total-climb'),
  sportTrophy('mtb', 'mtbClimbs15k', 'mtb-15k-climb', 'Première singletrack', 1, 'common', 'Faire au moins 15 km avec plus de 150 m de D+ en une sortie VTT.', 'count', 'mtb-distance-climb'),
  sportTrophy('mtb', 'mtbClimbs20k', 'mtb-20k-climb', 'Pilote des sentiers', 1, 'uncommon', 'Faire au moins 20 km avec plus de 250 m de D+ en une sortie VTT.', 'count', 'mtb-distance-climb'),
  sportTrophy('mtb', 'mtbClimbs', 'mtb-25k-climb', 'Pilote tout-terrain', 1, 'rare', 'Faire au moins 25 km avec plus de 350 m de D+ en une sortie VTT.', 'count', 'mtb-distance-climb'),
  sportTrophy('mtb', 'distance', 'mtb-total-50k', 'Premiers chemins', 50000, 'common', 'Cumuler 50 km en VTT.', 'meters', 'mtb-total'),
  sportTrophy('mtb', 'distance', 'mtb-300k', 'Pédaleur tout-terrain', 300000, 'rare', 'Cumuler 300 km en VTT.', 'meters', 'mtb-total'),
  sportTrophy('mtb', 'distance', 'mtb-750k', 'Explorateur tout-terrain', 750000, 'epic', 'Cumuler 750 km en VTT.', 'meters', 'mtb-total'),
  sportTrophy('mtb', 'distance', 'mtb-1500k', 'Légende tout-terrain', 1500000, 'legendary', 'Cumuler 1 500 km en VTT.', 'meters', 'mtb-total'),
  sportTrophy('mtb', 'duration', 'mtb-1h', 'Une heure en selle', 3600, 'common', 'Faire au moins une heure active en une sortie VTT.', 'seconds', 'mtb-duration'),
  sportTrophy('mtb', 'duration', 'mtb-2h', 'Endurance des chemins', 7200, 'rare', 'Faire au moins deux heures actives en une sortie VTT.', 'seconds', 'mtb-duration'),
  sportTrophy('mtb', 'duration', 'mtb-4h', 'Enduro du week-end', 14401, 'epic', 'Faire une sortie VTT de plus de quatre heures actives.', 'seconds', 'mtb-duration'),
  sportTrophy('mtb', 'elevation', 'mtb-climb-1000', 'Premières bosses', 1000, 'common', 'Cumuler 1 000 m de D+ en VTT.', 'elevation', 'mtb-total-climb'),
  sportTrophy('mtb', 'elevation', 'mtb-climb-5000', 'Grimpeur des bois', 5000, 'rare', 'Cumuler 5 000 m de D+ en VTT.', 'elevation', 'mtb-total-climb'),
  sportTrophy('mtb', 'elevation', 'mtb-climb', 'Grimpeur tout-terrain', 10000, 'epic', 'Cumuler 10 000 m de D+ en VTT.', 'elevation', 'mtb-total-climb'),
  sportTrophy('hike', 'longest', 'hike-8k', 'Sac sur le dos', 8000, 'common', 'Parcourir 8 km en une randonnée.', 'meters', 'hike-distance'),
  sportTrophy('hike', 'highestClimb', 'hike-climb', 'Marcheur d’altitude', 600, 'rare', 'Gravir 600 m de D+ en une randonnée.', 'elevation'),
  sportTrophy('hike', 'longest', 'hike-20k', 'Randonneur au long cours', 20000, 'epic', 'Parcourir 20 km en une randonnée.', 'meters', 'hike-distance'),
  sportTrophy('hike', 'distance', 'hike-total-25k', 'Sentiers familiers', 25000, 'common', 'Cumuler 25 km de randonnée.', 'meters', 'hike-total'),
  sportTrophy('hike', 'distance', 'hike-100k', 'Carnet d’itinérance', 100000, 'rare', 'Cumuler 100 km de randonnée.', 'meters', 'hike-total'),
  sportTrophy('hike', 'distance', 'hike-500k', 'Grand trekkeur', 500000, 'legendary', 'Cumuler 500 km de randonnée.', 'meters', 'hike-total'),
  sportTrophy('cross-country-ski', 'days', 'first-ski', 'Glisse hivernale', 1, 'common', 'Enregistrer une première sortie de ski de fond.', 'count'),
  sportTrophy('cross-country-ski', 'longest', 'ski-5k', 'Première longue glisse', 5000, 'common', 'Parcourir 5 km en une sortie de ski de fond.', 'meters', 'ski-distance'),
  sportTrophy('cross-country-ski', 'longest', 'ski-15k', 'Traceur de piste', 15000, 'rare', 'Parcourir 15 km en une sortie de ski de fond.', 'meters', 'ski-distance'),
  sportTrophy('cross-country-ski', 'duration', 'ski-90m', 'Cardio nordique', 5401, 'rare', 'Faire plus de 90 minutes actives de ski de fond en une sortie.', 'seconds'),
  sportTrophy('cross-country-ski', 'longest', 'ski-30k', 'Marathon nordique', 30000, 'epic', 'Parcourir 30 km en une sortie de ski de fond.', 'meters', 'ski-distance'),
  sportTrophy('cross-country-ski', 'distance', 'ski-total-25k', 'Habitué des pistes', 25000, 'common', 'Cumuler 25 km en ski de fond.', 'meters', 'ski-total'),
  sportTrophy('cross-country-ski', 'distance', 'ski-total-100k', 'Endurance nordique', 100000, 'rare', 'Cumuler 100 km en ski de fond.', 'meters', 'ski-total'),
  sportTrophy('cross-country-ski', 'distance', 'ski-200k', 'Esprit scandinave', 200000, 'epic', 'Cumuler 200 km en ski de fond.', 'meters', 'ski-total'),
  sportTrophy('swim', 'days', 'first-swim', 'Premier plongeon', 1, 'common', 'Enregistrer une première séance de natation.', 'count', 'swim-days'),
  sportTrophy('swim', 'days', 'swim-5-days', 'Rythme aquatique', 5, 'uncommon', 'Nager sur 5 jours distincts.', 'days', 'swim-days'),
  sportTrophy('swim', 'days', 'swim-15-days', 'Habitué du bassin', 15, 'rare', 'Nager sur 15 jours distincts.', 'days', 'swim-days'),
  sportTrophy('swim', 'days', 'swim-30-days', 'Pilier du bassin', 30, 'epic', 'Nager sur 30 jours distincts.', 'days', 'swim-days'),
  sportTrophy('swim', 'longest', 'swim-400m', 'Premières longueurs', 400, 'common', 'Nager 400 m en une séance.', 'meters', 'swim-distance'),
  sportTrophy('swim', 'longest', 'swim-1000m', 'Nageur régulier', 1000, 'uncommon', 'Nager 1 000 m en une séance.', 'meters', 'swim-distance'),
  sportTrophy('swim', 'longest', 'swim-2000m', 'Longue haleine', 2000, 'rare', 'Nager 2 000 m en une séance.', 'meters', 'swim-distance'),
  sportTrophy('swim', 'longest', 'swim-3000m', 'Nageur accompli', 3000, 'epic', 'Nager 3 000 m en une séance.', 'meters', 'swim-distance'),
  sportTrophy('swim', 'distance', 'swim-total-5k', 'Bassin familier', 5000, 'common', 'Cumuler 5 km de natation.', 'meters', 'swim-total'),
  sportTrophy('swim', 'distance', 'swim-total-20k', 'Nageur assidu', 20000, 'uncommon', 'Cumuler 20 km de natation.', 'meters', 'swim-total'),
  sportTrophy('swim', 'distance', 'swim-total-50k', 'Nageur de fond', 50000, 'rare', 'Cumuler 50 km de natation.', 'meters', 'swim-total'),
  sportTrophy('swim', 'distance', 'swim-total-100k', 'Grand bleu', 100000, 'epic', 'Cumuler 100 km de natation.', 'meters', 'swim-total'),
  sportTrophy('swim', 'duration', 'swim-20min', 'Séance découverte', 1200, 'common', 'Nager au moins 20 minutes actives en une séance.', 'seconds', 'swim-duration'),
  sportTrophy('swim', 'duration', 'swim-45min', 'Endurance aquatique', 2700, 'uncommon', 'Nager au moins 45 minutes actives en une séance.', 'seconds', 'swim-duration'),
  sportTrophy('swim', 'duration', 'swim-90min', 'Traversée longue', 5400, 'rare', 'Nager au moins 90 minutes actives en une séance.', 'seconds', 'swim-duration'),
  { id: 'four-sports-month', name: 'Touche-à-tout', description: 'Pratiquer quatre disciplines dans un même mois UTC.', target: 4, xpReward: 200, rarity: 'rare', unit: 'sports', metric: 'sportsInMonth' },
  { id: 'two-sports', name: 'Double pratique', description: 'Pratiquer deux disciplines du catalogue.', target: 2, xpReward: 100, rarity: 'common', unit: 'sports', metric: 'distinctSports', familyId: 'sports-variety' },
  { id: 'three-sports', name: 'Polyvalent', description: 'Pratiquer trois disciplines du catalogue.', target: 3, xpReward: 200, rarity: 'rare', unit: 'sports', metric: 'distinctSports', familyId: 'sports-variety' },
  { id: 'five-sports', name: 'Athlète éclectique', description: 'Pratiquer cinq disciplines du catalogue.', target: 5, xpReward: 250, rarity: 'epic', unit: 'sports', metric: 'distinctSports', familyId: 'sports-variety' },
  { id: 'seven-sports', name: 'Omnisport', description: 'Pratiquer sept disciplines du catalogue.', target: 7, xpReward: 350, rarity: 'legendary', unit: 'sports', metric: 'distinctSports', familyId: 'sports-variety' },
  { id: 'eight-sports', name: 'Omnisport complet', description: 'Pratiquer les huit disciplines du catalogue.', target: 8, xpReward: 350, rarity: 'legendary', unit: 'sports', metric: 'distinctSports', familyId: 'sports-variety' },
  { id: 'two-weeks', name: 'Le rythme est pris', description: 'Enregistrer une activité par semaine pendant deux semaines consécutives.', target: 2, xpReward: 100, rarity: 'common', unit: 'weeks', metric: 'consecutiveWeeks', familyId: 'weekly-streak' },
  { id: 'four-weeks', name: 'Série de fer', description: 'Enregistrer une activité par semaine pendant quatre semaines consécutives.', target: 4, xpReward: 200, rarity: 'rare', unit: 'weeks', metric: 'consecutiveWeeks', familyId: 'weekly-streak' },
  { id: 'twelve-weeks', name: 'Régularité d’or', description: 'Enregistrer une activité par semaine pendant douze semaines consécutives.', target: 12, xpReward: 250, rarity: 'epic', unit: 'weeks', metric: 'consecutiveWeeks', familyId: 'weekly-streak' },
];

/** Ancien palier du 20 km, remplacé par le semi-marathon : visible seulement avec son reçu. */
const firstRun20k = distance('first-run-20k', '20 km', 20000, 'rare', 200);

/** Nom actuel de chaque trophée, ancien palier du 20 km compris. */
const currentNames = new Map([...achievements, firstRun20k].map(({ id, name }) => [id, name]));

/** Nom actuel d'un trophée ; `undefined` pour un identifiant absent du catalogue. */
export function currentAchievementName(id: string): string | undefined {
  return currentNames.get(id);
}

export function achievementProgress(definition: Definition, facts: AchievementFacts): number {
  if ('difficulty' in definition) return facts.questsByDifficulty?.[definition.difficulty] ?? 0;
  if ('sport' in definition) return facts.sports?.[definition.sport]?.[definition.metric] ?? 0;
  return Number(facts[definition.metric] ?? 0);
}

/** Trophées dont l'objectif est atteint dans `after` mais ne l'était pas dans `before`. */
export function newlyUnlockedAchievements(before: AchievementFacts, after: AchievementFacts) {
  return achievements
    .filter((definition) => achievementProgress(definition, before) < definition.target
      && achievementProgress(definition, after) >= definition.target)
    .map(({ id, name }) => ({ id, name }));
}

export function achievementViews(facts: AchievementFacts, claims: ReadonlyMap<string, ClaimReceipt>) {
  const visible = claims.has(firstRun20k.id) ? [...achievements, firstRun20k] : achievements;
  return visible.map((entry) => {
    const { metric, ...definition } = entry;
    const progress = Math.min(achievementProgress(entry, facts), definition.target);
    const claim = claims.get(definition.id);
    return {
      familyId: null as string | null, rarity: null as Rarity | null,
      unit: 'count' as 'count' | 'meters',
      ...definition, progress,
      sport: 'sport' in definition ? definition.sport : definition.familyId === 'run-distance' ? 'run' : null,
      status: claim ? 'claimed' as const : progress >= definition.target ? 'claimable' as const : 'locked' as const,
      xpReward: claim?.xpAwarded ?? definition.xpReward,
      obtainedAt: claim?.claimedAt ?? null,
    };
  });
}

export async function readFeaturedAchievements(repo: AchievementRepository, playerId: string) {
  const ids = await repo.readFeaturedIds(playerId);
  if (!ids.length) return [];
  const [facts, claims] = await Promise.all([repo.readFacts(playerId), repo.listClaims(playerId)]);
  return selectFeaturedAchievements(ids, achievementViews(facts, claims));
}

export function selectFeaturedAchievements(ids: string[], views: ReturnType<typeof achievementViews>) {
  return ids.flatMap((id) => {
    const best = views.filter((item) => (item.familyId ?? item.id) === id && item.status !== 'locked')
      .reduce<(typeof views)[number] | undefined>((top, item) =>
        !top || item.target > top.target ? item : top, undefined);
    if (!best) return [];
    const name = id === 'run-distance' ? `Cap sur la distance · ${best.name}` : best.name;
    return [{
      id,
      ...(best.id !== id ? { tierId: best.id } : {}),
      name,
      rarity: best.rarity,
      description: best.description,
    }];
  });
}

export interface ClaimReceipt {
  achievementId: string;
  claimedAt: Date;
  xpAwarded: number;
}
