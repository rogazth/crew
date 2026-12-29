import { usedPoints, usedSaid, type Limit } from "../../../lib/plans";
import { LimitBar } from "../../usage/LimitUse";

/** What is used of a limit, to be read from afar. `of`: whose it is, for who cannot see the card it is in. */
export function LimitTile({ limit, provider, of, now }: { limit: Limit; provider: string; of: string; now: number }) {
  const { label, left } = limit;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="flex items-baseline justify-between gap-3">
        <span className="flex flex-none items-baseline gap-1.5 whitespace-nowrap text-t2 tabular-nums">
          {left > 0 ? (
            <>
              <span className="text-name font-medium text-t1">{usedPoints(left)}%</span> used
            </>
          ) : (
            <span className="text-name font-medium text-t1">{usedSaid(left)}</span>
          )}
        </span>
        <span className="min-w-0 truncate text-label text-t2">{label}</span>
      </span>
      <LimitBar name={`${of}, ${label}`} provider={provider} limit={limit} now={now} large />
    </div>
  );
}
