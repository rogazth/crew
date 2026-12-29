import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { byMouse } from "../../../lib/media";
import { inkOf } from "../../../lib/plans";
import { dayTotal, tokensSaid, type TokenDays } from "../../../lib/tokens";
import { dayNamed } from "./dayNamed";
import { modelKey } from "./modelKey";

/** How far apart the days that are named are, back from today. */
const apart = (count: number) => (count <= 7 ? 2 : count <= 14 ? 4 : 7);

type DayChartProps = {
  use: TokenDays;
  /** The day that is read, by its place. */
  held: number | null;
  /** The models that are read in the map: only their part of each day is lit. */
  lit: readonly string[] | null;
  onHold: (at: number | null, of: Element | null) => void;
  /** On a phone, where no pointer goes over them. */
  onTap: (at: number, of: Element) => void;
};

/** What was spent each day, one provider over another. A day is read under the pointer, and by the arrows. */
export function DayChart({ use: { days, providers, rules }, held, lit, onHold, onTap }: DayChartProps) {
  const last = days.length - 1;
  const top = rules.at(-1)!;
  const [read, setRead] = useState(last);
  const at = Math.min(held ?? read, last);
  const hold = (plot: Element, day: number) => {
    setRead(day);
    onHold(day, plot.querySelectorAll("[data-day]")[day] ?? null);
  };
  const under = ({ currentTarget, clientX }: { currentTarget: Element; clientX: number }) => {
    const { left, width } = currentTarget.getBoundingClientRect();
    return Math.min(last, Math.max(0, Math.floor(((clientX - left) / width) * days.length)));
  };
  const point = (event: PointerEvent) => {
    const day = under(event);
    if (byMouse(event) && day !== held) hold(event.currentTarget, day);
  };
  const press = (event: KeyboardEvent) => {
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    hold(event.currentTarget, Math.min(last, Math.max(0, next)));
  };
  // The one that is first in the list stands on the ground.
  const stacked = providers.toReversed();
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 text-label text-t3 tabular-nums">
      {/* As high as the plot, each word on its rule. */}
      <div aria-hidden className="relative h-36 w-8 in-data-phone:w-10">
        {rules.map((many) => (
          <span key={many} className="absolute left-0" style={{ bottom: `${(many / top) * 100}%`, translate: "0 50%" }}>
            {tokensSaid(many)}
          </span>
        ))}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Tokens by day"
        aria-readonly
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={at}
        aria-valuetext={`${dayNamed(days, at)}, ${tokensSaid(dayTotal(providers, at))}`}
        className="relative flex h-36 touch-pan-y items-stretch rounded-r1 outline-none focus-visible:shadow-[0_0_0_1px_var(--t3)]"
        onPointerMove={point}
        onPointerLeave={() => onHold(null, null)}
        onBlur={() => onHold(null, null)}
        onKeyDown={press}
        onClick={(event) => {
          const day = under(event);
          onTap(day, event.currentTarget.querySelectorAll("[data-day]")[day]!);
        }}
      >
        {rules.map((many) => (
          <span key={many} aria-hidden className="absolute inset-x-0 h-px bg-line" style={{ bottom: `${(many / top) * 100}%` }} />
        ))}
        {days.map((day, on) => (
          <span key={day} data-day="" aria-hidden className={`relative flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-0.5 transition-opacity duration-120 ${held !== null && held !== on ? "opacity-45" : ""}`}>
            {stacked.map(
              ({ provider, byDay, models }) =>
                byDay[on]! > 0 && (
                  <span key={provider} className="flex min-h-px w-full max-w-7 flex-none flex-col-reverse overflow-hidden rounded-[2px] first:rounded-t-[4px]" style={{ height: `calc(${(byDay[on]! / top) * 100}% - 1px)` }}>
                    {models.map(({ model, byDay: its }) => (
                      <i key={model} className="block min-h-0 transition-opacity duration-120" style={{ height: `${(its[on]! / byDay[on]!) * 100}%`, background: inkOf(provider), opacity: lit !== null && !lit.includes(modelKey(provider, model)) ? 0.22 : 1 }} />
                    ))}
                  </span>
                ),
            )}
          </span>
        ))}
      </div>
      <div aria-hidden className="relative col-start-2 h-4">
        {days.map(
          (day, on) =>
            (last - on) % apart(days.length) === 0 && (
              <span key={day} className={`absolute whitespace-nowrap ${on === last ? "right-0" : "-translate-x-1/2"}`} style={on === last ? undefined : { left: `${((on + 0.5) / days.length) * 100}%` }}>
                {dayNamed(days, on)}
              </span>
            ),
        )}
      </div>
    </div>
  );
}
