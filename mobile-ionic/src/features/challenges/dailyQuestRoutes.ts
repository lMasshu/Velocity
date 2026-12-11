import { haversineMeters } from "../../services/geo";
import { fetchMultiPointRoute } from "../../services/mapboxDirections";
import {
  findNearbyPoiTarget,
  generateRandomQuest,
  QuestPoiUnavailableError,
  type GeneratedQuest,
} from "../../services/questGenerator";
import { getQuestCheckpoints } from "../../services/questProgress";

const MAX_POI_ROAD_GAP_METERS = 250;

export function questDistanceToleranceKm(targetKm: number): number {
  return Math.max(0.2, targetKm * 0.13);
}

export async function findDailyQuestRoute(
  type: "loop" | "poi",
  origin: [number, number],
  targetDistanceKm: number,
  mapboxToken?: string,
  profile?: Parameters<typeof generateRandomQuest>[0]["profile"],
  dailyReward?: Parameters<typeof generateRandomQuest>[0]["dailyReward"],
): Promise<GeneratedQuest | null> {
  const tolerance = questDistanceToleranceKm(targetDistanceKm);
  let best: GeneratedQuest | null = null;
  const triedPoi: [number, number][] = [];

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const poiTarget =
        type === "poi"
          ? await findNearbyPoiTarget(
              origin,
              mapboxToken,
              targetDistanceKm,
              undefined,
              triedPoi,
            )
          : undefined;
      if (poiTarget) triedPoi.push(poiTarget.coordinates);
      const quest = await generateRandomQuest({
        preferredType: type,
        userLocation: origin,
        targetDistanceKm,
        mapboxToken,
        profile,
        poiTarget,
        dailyReward,
      });
      if (
        quest.route.source === "offline-line" ||
        quest.route.coordinates.length < 2
      )
        continue;
      if (type === "poi") {
        const end = quest.route.coordinates.at(-1)!;
        if (
          quest.route.distanceKm <= targetDistanceKm + tolerance &&
          // Le centre d'un bois ou d'un étang est loin de la route ; la
          // réussite se valide sur la fin du tracé, toujours atteignable.
          haversineMeters(end, quest.destination) <= MAX_POI_ROAD_GAP_METERS
        ) {
          const returnRoute = await fetchMultiPointRoute(
            [quest.destination, origin],
            {
              accessToken: mapboxToken,
              costing: profile,
            },
          ).catch(() => undefined);
          return returnRoute && returnRoute.source !== "offline-line"
            ? { ...quest, returnRoute }
            : quest;
        }
        continue;
      }

      const checkpoints = getQuestCheckpoints(quest);
      const finish = checkpoints.at(-1);
      if (
        !finish ||
        !checkpoints
          .slice(0, -1)
          .some((point) => haversineMeters(point, finish) > 100)
      )
        continue;
      const difference = Math.abs(quest.route.distanceKm - targetDistanceKm);
      if (difference <= tolerance) return quest;
      if (
        !best ||
        difference < Math.abs(best.route.distanceKm - targetDistanceKm)
      )
        best = quest;
    } catch (error) {
      if (error instanceof QuestPoiUnavailableError) break;
      if (attempt === 2 && !best) throw error;
    }
  }
  return best;
}
