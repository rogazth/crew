import { Mark } from "../../kit/Mark";
import type { Left } from "../../lib/plans";
import { ago } from "../../lib/time";
import { LeftSaid, PaceBar } from "./LimitLeft";

/** A machine reads them as turns end. Past this, what was spent somewhere else may be missing. */
const STALE_MS = 3_600_000;

/** One plan with each of its limits. */
export function PlanCard({ plan: { provider, plan, limits, readAt }, name, now }: { plan: Left; name: string; now: number }) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <header className="flex min-w-0 items-center gap-2 leading-5">
        <Mark provider={provider} />
        <h2 title={name} className="min-w-0 truncate font-medium text-t1">
          {name}
        </h2>
        {plan && <span className="flex-none text-small text-t3">{plan}</span>}
        {now - readAt > STALE_MS && <span className="ml-auto flex-none text-small text-t3">Read {ago(readAt, now)}</span>}
      </header>
      {limits.map((limit) => (
        <div key={limit.id} className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between gap-2 leading-5">
            <span className="truncate text-t2">{limit.label}</span>
            <LeftSaid left={limit.left} />
          </span>
          <PaceBar name={`${name}, ${limit.label}`} provider={provider} limit={limit} now={now} />
        </div>
      ))}
    </section>
  );
}
