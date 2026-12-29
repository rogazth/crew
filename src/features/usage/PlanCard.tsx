import { Mark } from "../../kit/Mark";
import type { Left } from "../../lib/plans";
import { ago } from "../../lib/time";
import { LimitBar, UsedSaid } from "./LimitUse";
import { STALE_MS } from "./stale";

/** One plan with each of its limits. */
export function PlanCard({ plan: { provider, plan, limits, readAt }, name, now }: { plan: Left; name: string; now: number }) {
  return (
    <section aria-label={name} className="flex flex-col gap-3">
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
            <UsedSaid left={limit.left} />
          </span>
          <LimitBar name={`${name}, ${limit.label}`} provider={provider} limit={limit} now={now} />
        </div>
      ))}
    </section>
  );
}
