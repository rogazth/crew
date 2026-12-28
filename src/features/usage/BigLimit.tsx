import { SegMeter } from "../../kit/SegMeter";
import { aboutLong, inkOf, leftSaid, paceOf, paceTip, pointsOf, renewalSaid, type Limit } from "../../lib/plans";

/** What is left of a limit, to be read from afar where there is room. */
export function BigLimit({ limit, provider, of, now }: { limit: Limit; provider: string; of: string; now: number }) {
  const { label, left, renewsAt } = limit;
  const pace = paceOf(limit, now);
  return (
    // A hairline before each but the first of its line, which the card’s own edge covers.
    <div className="relative flex min-w-0 flex-col pr-5 pl-4 @min-[620px]:[&:not(:first-child)]:pl-5 @min-[620px]:[&:not(:first-child)]:before:absolute @min-[620px]:[&:not(:first-child)]:before:inset-y-0.5 @min-[620px]:[&:not(:first-child)]:before:left-0 @min-[620px]:[&:not(:first-child)]:before:w-px @min-[620px]:[&:not(:first-child)]:before:bg-line">
      {/* Where they are one under another, each on one line. */}
      <span className="mb-2.5 flex items-baseline justify-between gap-3 @min-[620px]:flex-col @min-[620px]:gap-1">
        <span className="max-w-full min-w-0 truncate">{label}</span>
        <span className="flex flex-none items-baseline gap-1.5 whitespace-nowrap tabular-nums">
          <span className="font-medium text-t1 @min-[620px]:text-title">{pointsOf(left)}%</span>
          {left > 0 ? "left" : <span className="font-medium text-t1">{leftSaid(left)}</span>}
        </span>
      </span>
      <span data-tip={paceTip(pace)} data-tells={paceTip(pace)} style={{ color: inkOf(provider) }}>
        <SegMeter label={`${of}, ${label}, left`} filled={left} mark={pace?.even} />
      </span>
      <span className="mt-2.5 flex min-h-4 items-center justify-between gap-2 text-label text-t3">
        {renewsAt !== null && <span className="truncate">Renews {renewalSaid(renewsAt, now)}</span>}
        {pace?.runsOutIn != null && <span className="flex-none text-t2 tabular-nums">Runs out in {aboutLong(pace.runsOutIn)}</span>}
      </span>
    </div>
  );
}
