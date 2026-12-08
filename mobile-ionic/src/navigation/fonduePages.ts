import {
  createAnimation,
  getIonPageElement,
  type AnimationBuilder,
} from "@ionic/react";

/**
 * Transition des pages : simple fondu, sans glissement vertical.
 *
 * Le mode Android d'Ionic fait monter chaque page de 40 px sur 280 ms, ce qui
 * retarde l'affichage du contenu. Ici la page apparaît en fondu, plus vite.
 * Réglée globalement via `setupIonicReact({ navAnimation })`.
 */
export const fonduePages: AnimationBuilder = (_base, opts) => {
  const reduit = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  const retour = opts.direction === "back";
  const duree = reduit ? 1 : retour ? 140 : 160;

  const entrant = createAnimation()
    .addElement(getIonPageElement(opts.enteringEl))
    .beforeRemoveClass("ion-page-invisible")
    .fill("both")
    .fromTo("opacity", 0, 1);

  const racine = createAnimation()
    .duration(duree)
    .easing("ease-out")
    .addAnimation(entrant);

  if (opts.leavingEl) {
    const sortant = createAnimation()
      .addElement(getIonPageElement(opts.leavingEl))
      .fill("both")
      .fromTo("opacity", 1, 0);
    racine.addAnimation(sortant);
  }

  return racine;
};
