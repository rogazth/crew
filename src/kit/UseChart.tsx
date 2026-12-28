import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { nearest, percent, placeIn, spanOf, topOf, type Point } from "../lib/machineUse";
import { timeOfDay } from "../lib/time";
import { UseChartPlot } from "./UseChartPlot";

const RULES = [1, 0.5, 0];

const MINUTE = 60_000;
/** Where it starts, about: when each reading was is said by itself. */
const agoSaid = (ms: number) => (ms < MINUTE ? `${Math.round(ms / 1000)}s ago` : ms < 55 * MINUTE ? `${Math.round(ms / MINUTE)}m ago` : `${Math.round(ms / (60 * MINUTE))}h ago`);

type UseChartProps = {
  /** What it is of. */
  label: string;
  points: readonly Point[];
  /** Its colour, as a text’s: what it is of has always the same. */
  className: string;
};

/** How much was used of something that has an end, up to now. Each reading is said under the pointer, and by the arrows. */
export function UseChart({ label, points, className }: UseChartProps) {
  const [at, setAt] = useState<number | null>(null);
  const { from, to } = spanOf(points);
  const top = topOf(points);
  const { x, y } = placeIn(points, top);
  const held = at === null ? null : nearest(points, at);
  const read = held === null ? null : points[held]!;
  const last = points.at(-1);
  const said = ({ at: moment, share }: Point) => `${percent(share)} at ${timeOfDay(moment)}`;

  const point = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect();
    setAt(from + ((clientX - left) / width) * (to - from));
  };
  const press = (event: KeyboardEvent) => {
    const now = held ?? points.length - 1;
    const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: points.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setAt(points[Math.min(points.length - 1, Math.max(0, next))]!.at);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5 text-mini text-t3 tabular-nums">
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${label}, history`}
        aria-readonly
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(((read ?? last)?.share ?? 0) * 100)}
        aria-valuetext={read || last ? said((read ?? last)!) : undefined}
        className={`relative h-32 touch-pan-y rounded-r1 outline-none focus-visible:shadow-[0_0_0_1px_var(--t3)] ${className}`}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={press}
      >
        {RULES.map((share) => (
          <span key={share} aria-hidden className="absolute inset-x-0 h-px bg-line" style={{ top: `${(1 - share) * 100}%` }} />
        ))}
        <UseChartPlot points={points} top={top} />
        {read && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0" style={{ left: `${x(read)}%` }}>
            <span className="absolute inset-y-0 w-px -translate-x-1/2 bg-faint" />
            <span className="absolute size-2 -translate-1/2 rounded-full bg-current shadow-[0_0_0_2px_var(--card)]" style={{ top: `${y(read)}%` }} />
            <span
              className={`absolute top-0 z-1 flex items-center gap-1.5 rounded-r1 bg-ink px-2 py-1 leading-4 font-medium whitespace-nowrap text-onink shadow-float ${x(read) < 50 ? "left-2.5" : "right-2.5"}`}
            >
              {said(read)}
            </span>
          </span>
        )}
      </div>
      {/* As high as the plot, each word on its rule. */}
      <div aria-hidden className="relative w-8">
        {RULES.map((share) => (
          <span key={share} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - share) * 100}%` }}>
            {Number((top * share * 100).toFixed(1))}%
          </span>
        ))}
      </div>
      <div aria-hidden className="flex justify-between">
        <span>{points.length > 1 && agoSaid(to - from)}</span>
        <span>Now</span>
      </div>
    </div>
  );
}
