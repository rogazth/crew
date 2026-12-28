import type { ReactNode } from "react";
import { Meter } from "../../../kit/Meter";
import { SegMeter } from "../../../kit/SegMeter";
import type { Provider } from "../../../lib/models";
import { aboutLong, inkOf, paceOf, paceTip, pointsOf, renewalSaid, type Left, type Limit } from "../../../lib/plans";
import { ago } from "../../../lib/time";
import { flowKeyOf, useProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { LeftSaid } from "../../usage/LimitLeft";
import { AccountMore } from "./AccountMore";
import { AccountName } from "./AccountName";
import { AddAccount } from "./AddAccount";
import { DefaultStar } from "./DefaultStar";
import { ProviderTile } from "./ProviderTile";
import { SignInState } from "./SignInState";
import { whoOf } from "./words";

/** A machine reads them as turns end. Past this, what was spent somewhere else may be missing. */
const STALE_MS = 3_600_000;
/** How many limits of an account that is not the first are seen. */
const SEEN = 2;

type ProviderTrayProps = {
  provider: Provider;
  /** Those that work, the default first. */
  accounts: readonly ProviderAccount[];
  /** There are more than one, with those that do not. */
  several: boolean;
  /** What is left of each, by its id. */
  left: ReadonlyMap<string, Left>;
  now: number;
};

/** A provider the person is signed in to: what is left of the account agents use, and under it the others. */
export function ProviderTray({ provider: { id, name }, accounts, several, left, now }: ProviderTrayProps) {
  const adds = useProviders((state) => id in state.flows);
  const [lead, ...rest] = accounts;
  return (
    <section aria-label={name} className="rounded-[16px] bg-box p-1">
      {lead && <LeadAccount account={lead} name={name} several={several} left={left.get(lead.id)} now={now} />}
      {rest.length > 0 && (
        <div role="list" aria-label={`Other accounts of ${name}`}>
          {rest.map((account) => (
            <OtherAccount key={account.id} account={account} name={name} left={left.get(account.id)} now={now} />
          ))}
        </div>
      )}
      {adds && (
        <div className="py-2 pr-2 pl-4 [--card:var(--raised)]">
          <SignInState flowKey={id} name={name} />
        </div>
      )}
    </section>
  );
}

function LeadAccount({ account, name, several, left, now }: { account: ProviderAccount; name: string; several: boolean; left: Left | undefined; now: number }) {
  const { provider, plan } = account;
  const limits = left?.limits ?? [];
  // Two or three stand side by side; four, two by two.
  const columns = limits.length === 4 ? "@min-[620px]:grid-cols-2" : ["", "@min-[620px]:grid-cols-1", "@min-[620px]:grid-cols-2"][limits.length] ?? "@min-[620px]:grid-cols-3";
  return (
    <div role="group" aria-label={whoOf(account)} className="rounded-r3 bg-card shadow-lift">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 pt-4 pr-3 pl-4 @min-[520px]:flex-nowrap [&_button]:[--card:var(--raised)]">
        <ProviderTile id={provider} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium text-t1">{name}</span>
          <span className="min-w-0 text-small">
            <AccountName who={whoOf(account)} plan={plan ?? left?.plan} />
          </span>
        </span>
        {left && now - left.readAt > STALE_MS && <span className="flex-none text-small text-t3">Read {ago(left.readAt, now)}</span>}
        {/* In a narrow page it goes under the account, whose name it would cut. */}
        <span className="order-last flex w-full pl-9 empty:hidden @min-[520px]:order-none @min-[520px]:w-auto @min-[520px]:pl-0">
          <AddAccount provider={provider} />
        </span>
        <span className="flex flex-none items-center gap-1">
          {several && <DefaultStar account={account} />}
          <AccountMore account={account} several={several} />
        </span>
      </div>
      <Again account={account} name={name} />
      {limits.length > 0 ? (
        <div className={`grid grid-cols-[minmax(0,1fr)] gap-y-5 pt-5 pb-[18px] ${columns}`}>
          {limits.map((limit) => (
            <BigLimit key={limit.id} limit={limit} provider={provider} of={name} now={now} />
          ))}
        </div>
      ) : (
        <p className="px-4 pt-3 pb-4 text-t3">No known limits</p>
      )}
    </div>
  );
}

/** What is left of a limit, to be read from afar. */
function BigLimit({ limit, provider, of, now }: { limit: Limit; provider: string; of: string; now: number }) {
  const { label, left, renewsAt } = limit;
  const pace = paceOf(limit, now);
  return (
    // A hairline before each but the first of its line, which the card’s own edge covers.
    <div className="relative flex min-w-0 flex-col pr-5 pl-4 @min-[620px]:[&:not(:first-child)]:pl-5 @min-[620px]:[&:not(:first-child)]:before:absolute @min-[620px]:[&:not(:first-child)]:before:inset-y-0.5 @min-[620px]:[&:not(:first-child)]:before:left-0 @min-[620px]:[&:not(:first-child)]:before:w-px @min-[620px]:[&:not(:first-child)]:before:bg-line">
      <span className="truncate font-medium">{label}</span>
      <span className="mt-2 mb-3 flex items-baseline gap-1.5 text-head whitespace-nowrap tabular-nums">
        <span className="text-[38px] leading-[42px] font-medium tracking-[-0.025em] text-t1">{pointsOf(left)}%</span>
        {left > 0 ? "left" : <LeftSaid left={left} />}
      </span>
      <span data-tip={paceTip(pace)} data-tells={paceTip(pace)} style={{ color: inkOf(provider) }}>
        <SegMeter label={`${of}, ${label}, left`} filled={left} mark={pace?.even} />
      </span>
      <span className="mt-2.5 flex min-h-4 items-center justify-between gap-2 text-small text-t3">
        {renewsAt !== null && <span className="truncate">Renews {renewalSaid(renewsAt, now)}</span>}
        {pace?.runsOutIn != null && <span className="flex-none text-t2 tabular-nums">Runs out in {aboutLong(pace.runsOutIn)}</span>}
      </span>
    </div>
  );
}

function OtherAccount({ account, name, left, now }: { account: ProviderAccount; name: string; left: Left | undefined; now: number }) {
  const { plan, provider } = account;
  const who = whoOf(account);
  // One of a single model says little of the plan.
  const limits = (left?.limits ?? []).filter(({ id }) => !id.startsWith("seven_day_")).slice(0, SEEN);
  return (
    <div role="listitem" className="[--card:var(--raised)]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5 pt-3 pr-3 pb-2.5 pl-4">
        <span className="min-w-0 flex-1 font-medium text-t1">
          <AccountName who={who} plan={plan ?? left?.plan} />
        </span>
        {limits.length > 0 && (
          <span className="order-last flex w-full gap-4 pr-1 @min-[620px]:order-none @min-[620px]:w-auto @min-[620px]:gap-6 @min-[620px]:px-3">
            {limits.map((limit) => (
              <SmallLimit key={limit.id} limit={limit} provider={provider} of={who} now={now} />
            ))}
          </span>
        )}
        <span className="flex flex-none items-center gap-1">
          <DefaultStar account={account} />
          <AccountMore account={account} several />
        </span>
      </div>
      <Again account={account} name={name} />
    </div>
  );
}

function SmallLimit({ limit, provider, of, now }: { limit: Limit; provider: string; of: string; now: number }) {
  const pace = paceOf(limit, now);
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5 @min-[620px]:w-[150px] @min-[620px]:flex-none">
      <span className="flex min-w-0 items-center justify-between gap-2 text-small">
        <span className="truncate">{limit.label}</span>
        <LeftSaid left={limit.left} />
      </span>
      <span data-tip={paceTip(pace)} data-tells={paceTip(pace)} className="-my-1 block py-1" style={{ color: inkOf(provider) }}>
        <Meter label={`${of}, ${limit.label}, left`} filled={limit.left} mark={pace?.even} />
      </span>
    </span>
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
