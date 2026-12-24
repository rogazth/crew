import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { type Edge, setWidth, useShell, WIDTHS } from "./store";

const STEP = 16;

/** The seam between a side and the center: drag, arrows (Shift for bigger steps), Home, End, and double click to reset. */
export function Resizer({ edge }: { edge: Edge }) {
  const width = useShell((s) => (edge === "side" ? s.sideWidth : s.panelWidth));
  const { min, max, initial } = WIDTHS[edge];
  /** Which way the pointer has to go to make the side bigger. */
  const sign = edge === "side" ? 1 : -1;
  const drag = useRef<{ x: number; width: number } | null>(null);

  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, width };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.parentElement?.setAttribute("data-resizing", edge);
  };
  const move = (e: PointerEvent) => {
    if (drag.current) setWidth(edge, drag.current.width + (e.clientX - drag.current.x) * sign);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    e.currentTarget.parentElement?.removeAttribute("data-resizing");
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? STEP * 3 : STEP;
    const next = { ArrowRight: width + step * sign, ArrowLeft: width - step * sign, Home: min, End: max }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setWidth(edge, next);
  };

  return (
    <div
      className="resizer"
      data-edge={edge}
      role="separator"
      aria-orientation="vertical"
      aria-label={edge === "side" ? "Resize sidebar" : "Resize workspace"}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDoubleClick={() => setWidth(edge, initial)}
      onKeyDown={onKeyDown}
    />
  );
}
