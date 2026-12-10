import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { DailyQuestFix } from "../../services/apiClient";
import {
  generateRandomQuest,
  type GeneratedQuest,
} from "../../services/questGenerator";
import type { ActiveWorkoutController } from "../recording/useActiveWorkout";
import { DEFAULT_MAP_CENTER, type useWorkoutMap } from "./useWorkoutMap";

type WorkoutMapApi = ReturnType<typeof useWorkoutMap>;

export interface MapQuestOptions {
  /**
   * Quête suivie. Son état reste dans la page : useActiveWorkout en dépend,
   * et ce hook a besoin de la carte, créée après la sortie.
   */
  activeQuest: GeneratedQuest | null;
  setActiveQuest: (quest: GeneratedQuest | null) => void;
  workout: ActiveWorkoutController;
  map: Pick<
    WorkoutMapApi,
    | "token"
    | "mapInstance"
    | "showRoute"
    | "clearRoute"
    | "showQuestDestination"
  >;
  /** Le tracé de la quête remplace celui du parcours suivi : la page l'oublie sans l'effacer. */
  dropGuideRoute: () => void;
}

/**
 * Quêtes sur l'écran Enregistrer : défi du jour transmis par Défis, quête
 * générée depuis le panneau Admin, et fin de quête.
 */
export function useMapQuest({
  activeQuest,
  setActiveQuest,
  workout,
  map,
  dropGuideRoute,
}: MapQuestOptions) {
  const location = useLocation();
  const navigate = useNavigate();
  const { token, mapInstance, showRoute, clearRoute, showQuestDestination } =
    map;
  const [resumedFixes, setResumedFixes] = useState<DailyQuestFix[]>([]);
  // Génération rapide de quête sur commande depuis le panel Admin
  const [isGeneratingAdminQuest, setIsGeneratingAdminQuest] = useState(false);

  // Acceptation d'une quête générée
  const handleAcceptQuest = useCallback(
    (quest: GeneratedQuest) => {
      // Le tracé de la quête remplace celui du parcours : rien à effacer ensuite.
      dropGuideRoute();
      setActiveQuest(quest);
      showRoute([quest.route.coordinates], true);
      // Marqueur objectif POI de quête
      if (quest.type === "poi") {
        showQuestDestination(quest.title, quest.destination);
      }
    },
    [dropGuideRoute, setActiveQuest, showRoute, showQuestDestination],
  );

  useEffect(() => {
    const handoff = location.state as {
      dailyQuest?: GeneratedQuest;
      fixes?: DailyQuestFix[];
    } | null;
    const quest = handoff?.dailyQuest;
    if (!quest?.attempt) return;
    setResumedFixes(handoff?.fixes ?? []);
    handleAcceptQuest(quest);
    navigate(location.pathname + location.search + location.hash, {
      replace: true,
      state: null,
    });
  }, [handleAcceptQuest, location, navigate]);

  const handleAdminGenerateQuest = async (
    type: "loop" | "poi",
    distanceKm: number,
  ) => {
    setIsGeneratingAdminQuest(true);
    try {
      // 1. Suppression du chemin et de la quête précédente
      clearRoute();
      setActiveQuest(null);
      workout.resetWorkout();

      // 2. Origine de départ : position du joueur (réelle ou simulée)
      const origin =
        workout.metrics.currentPosition?.coords || DEFAULT_MAP_CENTER;

      // 3. Génération procédurale
      const newQuest = await generateRandomQuest({
        userLocation: origin,
        preferredType: type,
        targetDistanceKm: distanceKm,
        mapboxToken: token,
        mapInstance: mapInstance.current,
      });

      // 4. Lancement direct
      handleAcceptQuest(newQuest);
    } catch (err) {
      console.error("Erreur génération quête admin :", err);
    } finally {
      setIsGeneratingAdminQuest(false);
    }
  };

  const handleAdminClearQuest = () => {
    clearRoute();
    setActiveQuest(null);
    workout.resetWorkout();
  };

  /** Quête terminée ou abandonnée ; un défi du jour ramène à Défis. */
  const finishQuest = () => {
    setActiveQuest(null);
    clearRoute();
    if (activeQuest?.attempt) navigate("/defis");
  };

  return {
    resumedFixes,
    isGeneratingAdminQuest,
    handleAdminGenerateQuest,
    handleAdminClearQuest,
    finishQuest,
  };
}
