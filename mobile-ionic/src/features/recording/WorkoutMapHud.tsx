import { ReactNode, useId, useRef, useState } from "react";
import "./WorkoutMapHud.css";

export default function WorkoutMapHud({
  metrics,
  actions,
  notice,
}: {
  metrics: ReactNode;
  actions: ReactNode;
  /** Alerte affichée même quand les métriques sont repliées (ex. GPS refusé). */
  notice?: ReactNode;
}): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const origin = useRef<{ y: number; id: number } | null>(null);
  const moved = useRef(false);
  const id = useId();
  return (
    <div
      className={`map-workout-live-hud sq-workout-hud ${drag !== null ? "is-dragging" : ""}`}
      style={{ transform: drag === null ? undefined : `translateY(${drag}px)` }}
      aria-label="Données d'enregistrement"
    >
      <button
        className="sq-hud-handle"
        type="button"
        aria-expanded={!collapsed}
        aria-controls={id}
        aria-label={
          collapsed ? "Déplier les métriques" : "Replier les métriques"
        }
        onClick={(event) => {
          if (!moved.current || event.detail === 0)
            setCollapsed((value) => !value);
          moved.current = false;
        }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          origin.current = { y: event.clientY, id: event.pointerId };
          moved.current = false;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag(0);
        }}
        onPointerMove={(event) => {
          if (origin.current?.id !== event.pointerId) return;
          const delta = event.clientY - origin.current.y;
          if (Math.abs(delta) > 4) moved.current = true;
          setDrag(Math.max(-72, Math.min(72, delta)));
        }}
        onPointerUp={(event) => {
          if (origin.current?.id !== event.pointerId) return;
          const delta = event.clientY - origin.current.y;
          if (Math.abs(delta) >= 48) setCollapsed(delta > 0);
          origin.current = null;
          setDrag(null);
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          origin.current = null;
          moved.current = true;
          setDrag(null);
        }}
        onLostPointerCapture={() => {
          origin.current = null;
          setDrag(null);
        }}
      >
        <span aria-hidden="true">━</span>
      </button>
      {notice}
      <div id={id} hidden={collapsed} className="map-workout-live-metrics">
        {metrics}
      </div>
      <div className="map-workout-live-actions">{actions}</div>
    </div>
  );
}
