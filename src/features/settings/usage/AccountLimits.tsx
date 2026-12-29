import { providerName } from "../../../lib/models";
import type { Left } from "../../../lib/plans";
import { ago } from "../../../lib/time";
import { STALE_MS } from "../../usage/stale";
import { AccountName } from "../providers/AccountName";
import { ProviderTile } from "../providers/ProviderTile";
import { LimitField } from "./LimitField";

/** Side by side where there is room, and no more than three to a line. */
const ACROSS: Readonly<Record<number, string>> = { 1: "", 2: "@min-[620px]:grid-cols-2", 3: "@min-[620px]:grid-cols-3", 4: "@min-[620px]:grid-cols-2" };

/** All that is left of an account, limit by limit. */
export function AccountLimits({ of: { provider, who, plan, limits, readAt }, now }: { of: Left; now: number }) {
  const name = providerName(provider);
  const whose = who ? `${name}, ${who}` : name;
  return (
    <section aria-label={whose} className="flex flex-col gap-4 rounded-r3 bg-card p-4 shadow-lift">
      <header className="flex min-w-0 items-center gap-2.5">
        <ProviderTile id={provider} size={28} />
        <h3 className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className="flex-none font-medium text-t1">{name}</span>
          {(who ?? plan) && (
            <span className="min-w-0 text-label text-t3">
              <AccountName who={who ?? plan!} plan={plan} isDefault={false} />
            </span>
          )}
        </h3>
        {now - readAt > STALE_MS && <span className="flex-none text-label text-t3">Read {ago(readAt, now)}</span>}
      </header>
      <div className={`grid gap-x-6 gap-y-5 ${ACROSS[limits.length] ?? ACROSS[3]}`}>
        {limits.map((limit) => (
          <LimitField key={limit.id} limit={limit} provider={provider} of={whose} now={now} />
        ))}
      </div>
    </section>
  );
}
