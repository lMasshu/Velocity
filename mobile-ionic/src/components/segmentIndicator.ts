import type { CSSProperties } from "react";

/**
 * Variables CSS du fond qui glisse sous l'option choisie (classe `sq-segment-indicator`,
 * dans design-system.css) : nombre d'options et rang de l'option choisie.
 */
export function segmentStyle(count: number, index: number): CSSProperties {
  return {
    "--sq-seg-count": count,
    "--sq-seg-index": Math.max(0, index),
  } as CSSProperties;
}
