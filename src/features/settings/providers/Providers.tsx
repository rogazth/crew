import { useEffect, type ReactNode } from "react";
import { Empty } from "../../../kit/Empty";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { leftKey } from "../../../lib/left";
import { providerOf, PROVIDERS } from "../../../lib/models";
import { plansLeft, type Left } from "../../../lib/plans";
import { tokenDays } from "../../../lib/tokens";
import { useMissingProviders } from "../../../state/installed";
import { useProviders, watchProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { useProviderUse, watchProviderUse } from "../../../state/providerUse";
import { useSettings } from "../../../state/settings";
import { useMinute } from "../../routines/useMinute";
import { useBackToWorkspace } from "../back";
import { NeedCard } from "./NeedCard";
import { OtherProvider } from "./OtherProvider";
import { ProviderPage } from "./ProviderPage";
import { ProviderTray } from "./ProviderTray";
import { Tokens } from "./Tokens";

/** Whose agents the person can run: what is left of each account, or the machines of one provider. */
export default function Providers() {
  const inside = useSettings((state) => state.inside);
  const has = useProviders((state) => state.ways !== null);
  useEffect(watchProviders, []);
  useEffect(watchProviderUse, []);
  if (!has) return null;
  const provider = inside === null ? undefined : providerOf(inside);
  return provider ? <ProviderPage key={provider.id} provider={provider} /> : <Listed />;
}

/** Which of what was read is of which account. crewd knows them by email alone, which a plan of the person's and a team's can share. */
function leftOf(accounts: readonly ProviderAccount[], all: readonly Left[]): Map<string, Left> {
  return new Map(
    accounts.flatMap((account) => {
      const alike = accounts.filter(({ provider, who }) => provider === account.provider && who === account.who).length;
      const mine = all.filter(({ provider }) => provider === account.provider);
      const found = account.who === null ? (mine.length === 1 ? mine[0] : undefined) : mine.find(({ key, plan }) => key.toLowerCase() === `${account.provider} ${account.who!.toLowerCase()}` && (alike === 1 || plan === account.plan));
      return found ? [[account.id, found] as const] : [];
    }),
  );
}

function Listed() {
  const now = useMinute();
  const from = useSettings((state) => state.from);
  const missing = useMissingProviders();
  const { read, accounts, flows } = useProviders();
  const snapshots = Object.values(useProviderUse());
  const left = leftOf(accounts, plansLeft(snapshots.flatMap(({ readings }) => readings), now));
  const tokens = tokenDays(snapshots.flatMap(({ tokens }) => tokens), now);

  const of = (id: string) => accounts.filter(({ provider }) => provider === id);
  const need = accounts.filter(({ out }) => out);
  const on = PROVIDERS.filter(({ id }) => of(id).some(({ out }) => !out) || (of(id).length > 0 && id in flows));
  const others = PROVIDERS.filter(({ id }) => of(id).length === 0 && !missing.includes(id));
  // Where all of a provider's want the person, the first of them has what its tray would.
  const heads = (account: ProviderAccount) => of(account.provider).every(({ out }) => out) && of(account.provider)[0] === account;
  const spent = tokens.providers.length > 0 && (
    <Part name="Tokens, last 30 days">
      <Tokens use={tokens} />
    </Part>
  );
  return (
    <Page label="Providers" of={leftKey("settings", "providers")} lands>
      <PageHead title="Providers" {...useBackToWorkspace()} />
      {!read ? (
        <div className="grid h-40 place-items-center">
          <Spinner />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-4 pt-7 empty:hidden">
            {need.length > 0 && (
              <div role="list" aria-label="To fix" className="flex flex-col gap-2">
                {need.map((account) => (
                  <NeedCard key={account.id} account={account} heads={heads(account)} several={of(account.provider).length > 1} />
                ))}
              </div>
            )}
            {on.map((provider) => (
              <ProviderTray key={provider.id} provider={provider} accounts={of(provider.id).filter(({ out }) => !out)} several={of(provider.id).length > 1} left={left} now={now} />
            ))}
          </div>
          {accounts.length > 0 && spent}
          {others.length > 0 && (
            <Part name={accounts.length > 0 ? "Other providers" : null}>
              <div role="list" aria-label="Other providers" className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[620px]:grid-cols-2">
                {others.map((provider) => (
                  <OtherProvider key={provider.id} provider={provider} from={from === provider.id} />
                ))}
              </div>
            </Part>
          )}
          {accounts.length === 0 && spent}
          {accounts.length + others.length === 0 && !spent && <Empty of="page" lead={<Icon name="providers" />} title="No providers installed" />}
        </>
      )}
    </Page>
  );
}

function Part({ name, children }: { /** Null: it is all there is. */ name: string | null; children: ReactNode }) {
  return (
    <section className={name ? "mt-8" : "mt-7"}>
      {name && <h2 className="mb-2.5 text-head font-medium text-t1">{name}</h2>}
      {children}
    </section>
  );
}
