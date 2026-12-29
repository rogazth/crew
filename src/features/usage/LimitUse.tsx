import { Meter } from "../../kit/Meter";
import { inkOf, leftSaid, renewalSaid, type Limit } from "../../lib/plans";

/** "62% left", the same however much it is. Only one that is spent stands out. */
export function LeftSaid({ left }: { left: number }) {
  return (
    <span className={`flex-none text-small tabular-nums ${left <= 0 ? "font-medium text-t1" : "text-t2"}`}>
      {leftSaid(left)}
    </span>
  );
}

/** What is left of a limit as a bar in its provider's colour, and under it when it starts over. `large`: on a page of its own. */
export function LimitBar({ name, provider, limit: { left, renewsAt, lasts }, now, large = false }: { name: string; provider: string; limit: Limit; now: number; large?: boolean }) {
  return (
    <>
      <span className="block" style={{ color: inkOf(provider) }}>
        <Meter label={`${name}, left`} filled={left} thick={large ? 8 : 4} />
      </span>
      {renewsAt !== null && (
        <span className={`flex flex-wrap items-center justify-between gap-x-2 text-t3 tabular-nums ${large ? "text-label" : "text-small"}`}>
          <span className="ml-auto truncate">Renews {renewalSaid(renewsAt, lasts, now)}</span>
        </span>
      )}
    </>
  );
}
