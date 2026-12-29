import { Suspense, useEffect, useState } from "react";
import { ahead } from "../../../kit/ahead";
import { Empty } from "../../../kit/Empty";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { leftKey } from "../../../lib/left";
import { plansLeft } from "../../../lib/plans";
import { PRETENDS } from "../../../lib/pretend";
import type { UsageSnapshot } from "../../../lib/protocol";
import { tokenDays } from "../../../lib/tokens";
import { watchProviders } from "../../../state/providerAccounts";
import { useProviderUse, watchProviderUse } from "../../../state/providerUse";
import { watchSettingsFresh } from "../../../state/usageRefresh";
import { useMinute } from "../../routines/useMinute";
import { useBackToWorkspace } from "../back";
import { AccountLimits } from "./AccountLimits";
import { TokenUse } from "./TokenUse";
import { WayToProviders } from "./WayToProviders";

/** To see it in the ways that cannot be brought about at will. */
const LOOK = PRETENDS ? ahead(() => import("./UsageLook.pretend")) : null;

/** What is left of every account, limit by limit, and what the tokens went to. */
export default function Usage() {
  useEffect(watchProviderUse, []);
  useEffect(watchSettingsFresh, []);
  // Whether there is any to spend from.
  useEffect(watchProviders, []);
  const now = useMinute();
  const read = useProviderUse();
  const [looked, setLooked] = useState<UsageSnapshot | null>(null);
  const isRead = looked !== null || Object.keys(read).length > 0;
  const snapshots = looked ? [looked] : Object.values(read);
  const plans = plansLeft(snapshots.flatMap(({ readings }) => readings), now);
  const tokens = snapshots.flatMap(({ tokens }) => tokens);
  const hasTokens = tokenDays(tokens, now).total > 0;
  return (
    <Page label="Usage" of={leftKey("settings", "usage")} lands>
      <PageHead title="Usage" {...useBackToWorkspace()} />
      {!isRead ? (
        <div className="grid h-40 place-items-center">
          <Spinner />
        </div>
      ) : plans.length === 0 && !hasTokens ? (
        <Empty of="page" lead={<Icon name="usage" />} title="No usage yet">
          <WayToProviders />
        </Empty>
      ) : (
        <div className="pt-7">
          {plans.length > 0 && (
            <section aria-label="Limits" className="flex flex-col gap-3">
              {plans.map((plan) => (
                <AccountLimits key={plan.key} of={plan} now={now} />
              ))}
            </section>
          )}
          {hasTokens && <TokenUse tokens={tokens} now={now} />}
        </div>
      )}
      {LOOK && (
        <Suspense>
          <LOOK.Part now={now} onLook={setLooked} />
        </Suspense>
      )}
    </Page>
  );
}
