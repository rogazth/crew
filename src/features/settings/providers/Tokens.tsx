import { UseChartBar } from "../../../kit/UseChartBar";
import { providerName } from "../../../lib/models";
import { inkOf } from "../../../lib/plans";
import { tokensSaid, type TokenDays } from "../../../lib/tokens";
import { ProviderTile } from "./ProviderTile";
import { TokenChart } from "./TokenChart";

/** What every machine spent in the last days, by provider: whose account it was is not known. */
export function Tokens({ use }: { use: TokenDays }) {
  const whole = use.providers.reduce((sum, { total }) => sum + total, 0);
  return (
    <div className="grid gap-x-7 gap-y-5 rounded-r3 bg-card pt-[18px] pr-5 pb-3.5 pl-4 shadow-lift @min-[620px]:grid-cols-[minmax(0,1fr)_232px]">
      <TokenChart use={use} />
      <div role="list" aria-label="Tokens by provider" className="flex min-w-0 flex-col gap-[18px] self-center pb-1.5">
        {use.providers.map(({ provider, total }) => (
          <div key={provider} role="listitem" className="flex flex-col gap-2">
            <span className="flex min-w-0 items-center gap-2.5">
              <ProviderTile id={provider} size={28} />
              <span className="min-w-0 flex-1 truncate text-t1">{providerName(provider)}</span>
              <span className="flex-none font-medium text-t1 tabular-nums">{tokensSaid(total)}</span>
            </span>
            <span style={{ color: inkOf(provider) }}>
              <UseChartBar share={total / whole} className="h-1.5" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
