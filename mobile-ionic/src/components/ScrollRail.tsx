import { HTMLAttributes, useEffect, useRef, useState } from "react";
import "./ScrollRail.css";

/** Étirement maximal d'un rail tiré au-delà de son bord, en pixels. */
const MAX_STRETCH = 72;

/**
 * Distance dont le rail suit le doigt quand on tire au-delà du bord. La
 * résistance augmente avec le geste : on approche de MAX_STRETCH sans jamais
 * l'atteindre, puis le rail revient d'un coup de ressort au relâchement.
 */
export function elasticOffset(delta: number): number {
  const magnitude = Math.abs(delta);
  return (
    Math.sign(delta) * MAX_STRETCH * (1 - 1 / (magnitude / MAX_STRETCH + 1))
  );
}

export default function ScrollRail({
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () =>
      setMore(
        element.scrollWidth - element.clientWidth - element.scrollLeft > 2,
      );
    update();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    Array.from(element.children).forEach((child) => observer?.observe(child));
    element.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      element.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [children]);

  // Rail élastique : au-delà du premier ou du dernier élément, le doigt étire
  // la piste puis la relâche. Le défilement normal garde la main ailleurs.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
    ) {
      return;
    }
    let startX = 0;
    let startY = 0;
    let origin = 0;
    let stretching = false;
    let resetTimer: number | undefined;

    const paint = (offset: number) => {
      element.style.transform = offset ? `translate3d(${offset}px, 0, 0)` : "";
    };

    const release = () => {
      stretching = false;
      element.style.transition =
        "transform 320ms cubic-bezier(0.34, 1.56, 0.64, 1)";
      paint(0);
      resetTimer = window.setTimeout(() => {
        element.style.transition = "";
      }, 320);
    };

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      window.clearTimeout(resetTimer);
      element.style.transition = "";
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      stretching = false;
    };

    const onMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const dx = event.touches[0].clientX - startX;
      const dy = event.touches[0].clientY - startY;
      // Geste vertical : c'est la page qui défile, pas le rail.
      if (Math.abs(dy) > Math.abs(dx)) {
        if (stretching) release();
        return;
      }
      const atStart = element.scrollLeft <= 0;
      const atEnd =
        element.scrollLeft + element.clientWidth >= element.scrollWidth - 1;
      if (!((atStart && dx > 0) || (atEnd && dx < 0))) {
        if (stretching) release();
        return;
      }
      if (!stretching) {
        stretching = true;
        origin = dx;
      }
      // Le geste est consacré à l'étirement : le rail ne défile plus.
      event.preventDefault();
      element.style.transition = "";
      paint(elasticOffset(dx - origin));
    };

    const onEnd = () => {
      if (stretching) release();
    };

    element.addEventListener("touchstart", onStart, { passive: true });
    element.addEventListener("touchmove", onMove, { passive: false });
    element.addEventListener("touchend", onEnd);
    element.addEventListener("touchcancel", onEnd);
    return () => {
      window.clearTimeout(resetTimer);
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
      element.removeEventListener("touchend", onEnd);
      element.removeEventListener("touchcancel", onEnd);
      element.style.transform = "";
      element.style.transition = "";
    };
  }, []);

  return (
    <div className="sq-rail-wrap">
      <div {...props} ref={ref}>
        {children}
      </div>
      {more && (
        <button
          className="sq-rail-more"
          type="button"
          aria-label="Voir la suite des options"
          onClick={() => {
            ref.current?.scrollBy({
              left: Math.max(100, ref.current.clientWidth * 0.7),
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
                .matches
                ? "instant"
                : "smooth",
            });
          }}
        >
          ›
        </button>
      )}
    </div>
  );
}
