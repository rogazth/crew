import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { providerName } from "../../../lib/models";
import { inkOf } from "../../../lib/plans";
import { dateOf } from "../../../lib/time";
import { dayTotal, tokensSaid, type TokenDays } from "../../../lib/tokens";

/** Down to the ground. */
const RULES = [1, 2 / 3, 1 / 3, 0];
/** A day of each week, and today. */
const NAMED = [0, 7, 14, 21, 29];

/** What was spent each day, one provider over another. A day is read under the pointer, and by the arrows. */
export function TokenChart({ use: { days, providers, top } }: { use: TokenDays }) {
  const [held, setHeld] = useState<number | null>(null);
  const last = days.length - 1;
  const at = held ?? last;
  const nameOf = (day: number) => (day === last ? "Today" : dateOf(new Date(days[day]!)));
  const point = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect();
    setHeld(Math.min(last, Math.max(0, Math.floor(((clientX - left) / width) * days.length))));
  };
  const press = (event: KeyboardEvent) => {
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setHeld(Math.min(last, Math.max(0, next)));
  };
  // The one that is first in the list stands on the ground.
  const stacked = providers.toReversed();
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 text-label text-t3 tabular-nums">
      {/* As high as the plot, each word on its rule. */}
      <div aria-hidden className="relative h-33 w-8 in-data-phone:w-10">
        {RULES.map((share) => (
          <span key={share} className="absolute left-0 -translate-y-1/2" style={{ top: `${(1 - share) * 100}%` }}>
            {tokensSaid(top * share)}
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
        aria-valuetext={`${nameOf(at)}, ${tokensSaid(dayTotal(providers, at))}`}
        className="relative flex h-33 touch-pan-y items-stretch rounded-r1 outline-none focus-visible:shadow-[0_0_0_1px_var(--t3)]"
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setHeld(null)}
        onBlur={() => setHeld(null)}
        onKeyDown={press}
      >
        {RULES.map((share) => (
          <span key={share} aria-hidden className="absolute inset-x-0 h-px bg-line" style={{ top: `${(1 - share) * 100}%` }} />
        ))}
        {days.map((day, on) => (
          <span key={day} aria-hidden className={`relative flex min-w-0 flex-1 flex-col justify-end gap-0.5 px-0.5 transition-opacity duration-120 *:first:rounded-t-[3px] ${held !== null && held !== on ? "opacity-45" : ""}`}>
            {stacked.map(({ provider, byDay }) => byDay[on]! > 0 && <i key={provider} className="block min-h-px flex-none rounded-[1px]" style={{ height: `calc(${(byDay[on]! / top) * 100}% - 1px)`, background: inkOf(provider) }} />)}
          </span>
        ))}
        {held !== null && (
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-full z-1 mb-1 flex flex-col gap-0.5 rounded-r1 bg-ink px-2 py-1 leading-4 font-medium whitespace-nowrap text-onink shadow-float"
            style={{ left: `${((held + 0.5) / days.length) * 100}%`, translate: `${(-held / last) * 100}%` }}
          >
            {nameOf(held)}
            {providers.map(({ provider, byDay }) => (
              <span key={provider} className="flex items-center gap-1.5 font-normal">
                <i className="size-2 rounded-[2px]" style={{ background: inkOf(provider) }} />
                {providerName(provider)}
                <span className="ml-auto pl-3">{tokensSaid(byDay[held]!)}</span>
              </span>
            ))}
          </span>
        )}
      </div>
      <div aria-hidden className="relative col-start-2 h-4">
        {NAMED.map((on) => (
          <span key={on} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${((on + 0.5) / days.length) * 100}%` }}>
            {nameOf(on)}
          </span>
        ))}
      </div>
    </div>
  );
}
