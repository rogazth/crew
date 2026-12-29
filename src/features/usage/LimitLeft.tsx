import { Meter } from "../../kit/Meter";
import { aboutLong, inkOf, leftSaid, paceOf, paceTip, renewalSaid, type Limit } from "../../lib/plans";

/** "72% left", the same however little it is. Only one that is spent stands out. */
export function LeftSaid({ left }: { left: number }) {
  return (
    <span className={`flex-none text-small tabular-nums ${left <= 0 ? "font-medium text-t1" : "text-t2"}`}>
      {leftSaid(left)}
    </span>
  );
}

/**
 * What is left of a limit as a bar in its provider's colour, whatever is left, and when it starts over. The mark on it is what an even pace would
 * leave: a bar that ends before it goes faster than the window, and says when it runs out.
 */
export function PaceBar({ name, provider, limit, now }: { name: string; provider: string; limit: Limit; now: number }) {
  const { left, renewsAt } = limit;
  const pace = paceOf(limit, now);
  const tip = paceTip(pace);
  return (
    <>
      <span data-tip={tip} data-tells={tip} className="-my-1 block py-1" style={{ color: inkOf(provider) }}>
        <Meter label={`${name}, left`} filled={left} mark={pace?.even} />
      </span>
      {renewsAt !== null && (
        <span className="flex flex-wrap items-center justify-between gap-x-2 text-small text-t3">
          <span className="truncate">Renews {renewalSaid(renewsAt, limit.lasts, now)}</span>
          {pace?.runsOutIn != null && <span className="flex-none text-t2 tabular-nums">Runs out in {aboutLong(pace.runsOutIn)}</span>}
        </span>
      )}
    </>
  );
}
