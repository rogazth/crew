import { Meter } from "../../kit/Meter";
import { inkOf, leftSaid, renewalSaid, usedSaid, type Limit } from "../../lib/plans";

/** "38% used", the same however much it is. Only one that is spent stands out. */
export function UsedSaid({ left }: { left: number }) {
  return (
    <span className={`flex-none text-small tabular-nums ${left <= 0 ? "font-medium text-t1" : "text-t2"}`}>
      {usedSaid(left)}
    </span>
  );
}

/** What is used of a limit as a bar in its provider's colour, whatever is used, and under it what is left and when it starts over. `large`: on a page of its own. */
export function LimitBar({ name, provider, limit: { left, renewsAt, lasts }, now, large = false }: { name: string; provider: string; limit: Limit; now: number; large?: boolean }) {
  return (
    <>
      <span className="block" style={{ color: inkOf(provider) }}>
        <Meter label={`${name}, used`} filled={1 - left} thick={large ? 8 : 4} />
      </span>
      <span className={`flex flex-wrap items-center justify-between gap-x-2 text-t3 tabular-nums ${large ? "text-label" : "text-small"}`}>
        {left > 0 && <span className="flex-none">{leftSaid(left)}</span>}
        {renewsAt !== null && <span className="ml-auto truncate">Renews {renewalSaid(renewsAt, lasts, now)}</span>}
      </span>
    </>
  );
}
