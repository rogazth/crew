import { useState } from "react";
import { CellField } from "../../../kit/CellField";
import { ChartDetail } from "../../../kit/ChartDetail";
import { useMedia } from "../../../kit/useMedia";
import { PHONE } from "../../../lib/media";
import { aboutLong, inkOf, leftSaid, paceOf, paceTip, pointsOf, renewalSaid, type Limit } from "../../../lib/plans";
import { Amount } from "./Details";

/** What is left of a limit, to be read from afar. `of`: whose it is, for who cannot see the card it is in. */
export function LimitField({ limit, provider, of, now }: { limit: Limit; provider: string; of: string; now: number }) {
  const { label, left, renewsAt, lasts } = limit;
  const [touched, setTouched] = useState<Element | null>(null);
  const phone = useMedia(PHONE);
  const pace = paceOf(limit, now);
  const renews = renewsAt === null ? null : renewalSaid(renewsAt, lasts, now);
  return (
    <div className="relative flex min-w-0 flex-col">
      <span className="mb-2 flex items-baseline justify-between gap-3">
        <span className="flex flex-none items-baseline gap-1.5 whitespace-nowrap text-t2 tabular-nums">
          {left > 0 ? (
            <>
              <span className="text-name font-medium text-t1">{pointsOf(left)}%</span> left
            </>
          ) : (
            <span className="text-name font-medium text-t1">{leftSaid(left)}</span>
          )}
        </span>
        <span className="min-w-0 truncate text-label text-t2">{label}</span>
      </span>
      <span data-tip={paceTip(pace)} style={{ color: inkOf(provider) }}>
        <CellField label={`${of}, ${label}, left`} filled={left} mark={pace?.even} />
      </span>
      <span className="mt-2 flex min-h-4 items-center justify-between gap-2 text-label text-t3">
        {renews !== null && <span className="truncate">Renews {renews}</span>}
        {pace?.runsOutIn != null && <span className="ml-auto flex-none text-t2 tabular-nums">Runs out in {aboutLong(pace.runsOutIn)}</span>}
      </span>
      {/* What a pointer reads in a tip: where there is none, a touch anywhere on the limit opens it. */}
      {phone && pace && (
        <>
          <button type="button" aria-label={`Details of ${of}, ${label}`} className="absolute -inset-1.5 rounded-r2" onClick={({ currentTarget }) => setTouched(currentTarget)} />
          <ChartDetail label={label} of={touched} side="top" onClose={() => setTouched(null)}>
            <span className="flex flex-col">
              <Amount name="Left" many={`${pointsOf(left)}%`} className="font-medium text-t1" />
              <Amount name="Left at an even pace" many={`${pointsOf(pace.even)}%`} />
              <Amount name="Renews" many={renews!} />
              {pace.runsOutIn !== null && <Amount name="Runs out" many={`in ${aboutLong(pace.runsOutIn)}`} />}
            </span>
          </ChartDetail>
        </>
      )}
    </div>
  );
}
