/**
 * Défilement élastique : quand une surface est déjà à son bord, tirer plus loin
 * étire son contenu sous le doigt puis le relâche d'un ressort.
 *
 * S'applique à la surface la plus proche qui défile : la page Ionic, ou la
 * liste imbriquée sous le doigt (conversation, panneau défilant). Les rails
 * horizontaux gèrent leur propre étirement et appellent `preventDefault` ; les
 * champs de saisie gardent leur défilement.
 */

/** Étirement maximal, en pixels, d'un contenu tiré au-delà de son bord. */
const MAX_STRETCH = 72;
/** Retour au repos : le dépassement donne le ressort. */
const RELEASE = "transform 320ms cubic-bezier(0.34, 1.56, 0.64, 1)";

/**
 * Distance dont le contenu suit le doigt quand on tire au-delà du bord. La
 * résistance augmente avec le geste : on approche de MAX_STRETCH sans jamais
 * l'atteindre.
 */
export function elasticOffset(delta: number): number {
  const magnitude = Math.abs(delta);
  return (
    Math.sign(delta) * MAX_STRETCH * (1 - 1 / (magnitude / MAX_STRETCH + 1))
  );
}

/** Le conteneur qui défile, dans l'ombre d'une page Ionic. */
function scrollElementOf(content: Element): HTMLElement | null {
  return (
    content.shadowRoot?.querySelector<HTMLElement>(".inner-scroll") ?? null
  );
}

/** Premier ancêtre qui défile verticalement : liste imbriquée, champ de texte. */
function nestedScroller(target: Element, stop: Element): HTMLElement | null {
  for (
    let node: Element | null = target;
    node && node !== stop;
    node = node.parentElement
  ) {
    if (node.scrollHeight <= node.clientHeight) continue;
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") {
      return node as HTMLElement;
    }
  }
  return null;
}

/**
 * Branche l'étirement sur toutes les pages montées. À appeler une fois, au
 * démarrage ; la valeur de retour retire les écouteurs.
 */
export function installElasticScroll(): () => void {
  if (typeof window === "undefined") return () => {};
  if (
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  ) {
    return () => {};
  }
  let scroller: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let startEdge: "top" | "bottom" | null = null;
  let origin = 0;
  let stretching = false;
  let resetTimer: number | undefined;

  const paint = (offset: number) => {
    if (!scroller) return;
    scroller.style.transform = offset ? `translate3d(0, ${offset}px, 0)` : "";
  };

  const release = () => {
    const element = scroller;
    stretching = false;
    scroller = null;
    if (!element) return;
    element.style.transition = RELEASE;
    element.style.transform = "";
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      element.style.transition = "";
    }, 320);
  };

  const onMove = (event: TouchEvent) => {
    if (!scroller || event.touches.length !== 1) return;
    // Un rail horizontal a déjà pris le geste.
    if (event.defaultPrevented) {
      if (stretching) release();
      return;
    }
    const dx = event.touches[0].clientX - startX;
    const dy = event.touches[0].clientY - startY;
    if (Math.abs(dx) > Math.abs(dy)) {
      if (stretching) release();
      return;
    }
    const atTop = scroller.scrollTop <= 0;
    const atBottom =
      scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    if (!((atTop && dy > 0) || (atBottom && dy < 0))) {
      if (stretching) release();
      return;
    }
    if (!stretching) {
      stretching = true;
      // Parti du bord, le geste étire dès le premier pixel ; arrivé au bord en
      // cours de route, l'étirement commence là où le doigt l'a atteint.
      origin = (atTop ? "top" : "bottom") === startEdge ? 0 : dy;
    }
    // Le geste sert à l'étirement : la page ne défile plus sous le doigt.
    event.preventDefault();
    scroller.style.transition = "";
    paint(elasticOffset(dy - origin));
  };

  const onStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) return;
    const target = event.target as Element | null;
    const content = target?.closest?.("ion-content");
    if (!target || !content) return;
    // Un champ de saisie garde son défilement et son curseur.
    if (target.closest("textarea, input, select, [contenteditable='true']")) {
      return;
    }
    // La surface la plus proche qui défile : une liste imbriquée (conversation,
    // panneau) ou, à défaut, la page elle-même.
    const element = nestedScroller(target, content) ?? scrollElementOf(content);
    // Une surface plus courte que son cadre, ou verrouillée, ne rebondit pas.
    if (!element || element.scrollHeight <= element.clientHeight + 1) return;
    const { overflowY } = getComputedStyle(element);
    if (overflowY !== "auto" && overflowY !== "scroll") return;
    window.clearTimeout(resetTimer);
    element.style.transition = "";
    scroller = element;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    startEdge =
      element.scrollTop <= 0
        ? "top"
        : element.scrollTop + element.clientHeight >= element.scrollHeight - 1
          ? "bottom"
          : null;
    stretching = false;
    // Écouteur non passif seulement pendant un geste qui peut étirer : le
    // défilement ordinaire garde la voie rapide du navigateur.
    window.addEventListener("touchmove", onMove, { passive: false });
  };

  const onEnd = () => {
    if (stretching) release();
    scroller = null;
    window.removeEventListener("touchmove", onMove);
  };

  window.addEventListener("touchstart", onStart, { passive: true });
  window.addEventListener("touchend", onEnd);
  window.addEventListener("touchcancel", onEnd);
  return () => {
    window.clearTimeout(resetTimer);
    window.removeEventListener("touchstart", onStart);
    window.removeEventListener("touchmove", onMove);
    window.removeEventListener("touchend", onEnd);
    window.removeEventListener("touchcancel", onEnd);
    if (scroller) {
      scroller.style.transform = "";
      scroller.style.transition = "";
    }
  };
}
