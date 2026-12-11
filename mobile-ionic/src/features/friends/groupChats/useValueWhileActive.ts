import { useState } from "react";

/**
 * Valeur tirée de l'adresse (onglet, contexte de retour), suivie tant que la page est
 * affichée. Ionic garde une page quittée montée sous la suivante, dont elle lit alors
 * l'adresse : elle garde plutôt sa dernière valeur affichée, pour que son animation de
 * sortie ne change ni d'onglet ni de bouton de retour.
 */
export function useValueWhileActive<T>(value: T, active: boolean): T {
  const [lastValue, setLastValue] = useState(value);

  // Mise à jour pendant le rendu (modèle « informations des rendus précédents » de React) :
  // la page affichée ne passe jamais par l'ancienne valeur.
  if (active && !Object.is(lastValue, value)) setLastValue(value);

  return active ? value : lastValue;
}
