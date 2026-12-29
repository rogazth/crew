import type { ReactNode } from "react";
import { Meter } from "../../../kit/Meter";
import type { Provider } from "../../../lib/models";
import { glanceOf, inkOf, pointsOf, type Left } from "../../../lib/plans";
import { ago } from "../../../lib/time";
import { flowKeyOf, useProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { openSettings } from "../../../state/settings";
import { LeftSaid } from "../../usage/LimitLeft";
import { STALE_MS } from "../../usage/stale";
import { AccountMore } from "./AccountMore";
import { AccountName } from "./AccountName";
import { ProviderTile } from "./ProviderTile";
import { SignInState } from "./SignInState";
import { whoOf } from "./words";

type ProviderTrayProps = {
  provider: Provider;
  /** Those that work. */
  accounts: readonly ProviderAccount[];
  /** There are more than one, with those that do not. */
  several: boolean;
  /** What is left of each, by its id. */
  left: ReadonlyMap<string, Left>;
  now: number;
};

/** A provider the person is signed in to: what is left of each of its accounts. */
export function ProviderTray({ provider: { name }, accounts, several, left, now }: ProviderTrayProps) {
  return (
    <section aria-label={name} className="flex flex-col gap-1 rounded-[16px] bg-box p-1">
      {accounts.map((account) => (
        <Account key={account.id} account={account} name={name} several={several} left={left.get(account.id)} now={now} />
      ))}
    </section>
  );
}

function Account({ account, name, several, left, now }: { account: ProviderAccount; name: string; several: boolean; left: Left | undefined; now: number }) {
  const { provider, plan } = account;
  // The window that runs now, or, of a plan with none within the day, the limit that is nearest.
  const limit = left && (glanceOf([left])[0]?.limit ?? left.nearest);
  return (
    <div role="group" aria-label={whoOf(account)} className="rounded-r3 bg-card shadow-lift">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-3 pr-3 pl-3.5 @min-[520px]:flex-nowrap [&_button]:[--card:var(--raised)]">
        <ProviderTile id={provider} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium text-t1">{name}</span>
          <span className="min-w-0 text-label">
            <AccountName who={whoOf(account)} plan={plan ?? left?.plan} isDefault={account.isDefault && several} />
          </span>
        </span>
        {limit && (
          // The way to all of its limits. In a narrow page it has a line of its own, under the words.
          <button
            type="button"
            aria-label={`Usage of ${name}, ${whoOf(account)}: ${limit.label}, ${pointsOf(limit.left)}% left`}
            className="relative order-last ml-9 flex min-h-7 flex-1 basis-full items-center gap-2.5 rounded-r2 px-2 text-left transition-colors duration-120 outline-none hover:bg-on focus-visible:shadow-[var(--focusring)] no-mouse:after:absolute no-mouse:after:inset-x-0 no-mouse:after:-inset-y-2 @min-[520px]:order-none @min-[520px]:ml-0 @min-[520px]:flex-none @min-[520px]:basis-auto"
            onClick={() => openSettings("usage")}
          >
            {now - left.readAt > STALE_MS && <span className="order-last text-label text-t3 @min-[520px]:-order-2">Read {ago(left.readAt, now)}</span>}
            <span data-tip={limit.label} className="block w-20 flex-none py-1" style={{ color: inkOf(provider) }}>
              <Meter label={`${name}, ${limit.label}, left`} filled={limit.left} />
            </span>
            {/* Before the bar where they are on the card’s own line: the bars of all the cards then end alike, whatever each says. */}
            <span className="flex-none @min-[520px]:-order-1 @min-[520px]:w-20 @min-[520px]:text-right">
              <LeftSaid left={limit.left} />
            </span>
          </button>
        )}
        <AccountMore account={account} several={several} />
      </div>
      <Again account={account} name={name} />
    </div>
  );
}

/** It works, and the person signs in to it again all the same. */
function Again({ account: { id, provider }, name }: { account: ProviderAccount; name: string }): ReactNode {
  const flowKey = flowKeyOf({ provider, accountId: id });
  return useProviders((state) => flowKey in state.flows) ? (
    <div className="px-4 py-2 [--card:var(--raised)]">
      <SignInState flowKey={flowKey} name={name} />
    </div>
  ) : null;
}
