import { HTMLAttributes, useEffect, useRef, useState } from "react";
import "./ScrollRail.css";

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
