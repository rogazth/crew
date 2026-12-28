import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { Empty } from "../../../kit/Empty";
import { Fan } from "../../../kit/Fan";
import { Mark } from "../../../kit/Mark";
import { Page, PageHead } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { leftKey } from "../../../lib/left";
import { providerOf, PROVIDERS } from "../../../lib/models";
import { plansLeft, type Left } from "../../../lib/plans";
import { tokenDays } from "../../../lib/tokens";
import { useProviders, watchProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { useProviderUse, watchProviderUse } from "../../../state/providerUse";
import { useSettings } from "../../../state/settings";
import { useMinute } from "../../routines/useMinute";
import { useBackToWorkspace } from "../back";
import { AddProvider } from "./AddProvider";
import { NeedCard } from "./NeedCard";
import { ProviderPage } from "./ProviderPage";
import { ProvidersLook } from "./ProvidersLook";
import { ProviderTray } from "./ProviderTray";
import { Tokens } from "./Tokens";
import { whoOf } from "./words";

const CARDS = PROVIDERS.map(({ id }) => ({ key: id, picture: <Mark provider={id} size={24} /> }));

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
  const read = useProviders((state) => state.read);
  const kept = useProviders((state) => state.accounts);
  // By who they are, and not the default first: making another one the default moves its star, and no card.
  const accounts = [...kept].sort((a, b) => whoOf(a).localeCompare(whoOf(b)) || a.id.localeCompare(b.id));
  const [adding, setAdding] = useState(false);
  const snapshots = Object.values(useProviderUse());
  const left = leftOf(accounts, plansLeft(snapshots.flatMap(({ readings }) => readings), now));
  const tokens = tokenDays(snapshots.flatMap(({ tokens }) => tokens), now);

  const of = (id: string) => accounts.filter(({ provider }) => provider === id);
  const need = accounts.filter(({ out }) => out);
  const on = PROVIDERS.filter(({ id }) => of(id).some(({ out }) => !out));
  const isEmpty = read && accounts.length === 0;
  const add = (
    <Button look="main" icon="plus" data-fans="" onClick={() => setAdding(true)}>
      Add
    </Button>
  );
  return (
    <Page label="Providers" of={leftKey("settings", "providers")} lands>
      <PageHead title="Providers" {...useBackToWorkspace()}>
        {read && !isEmpty && add}
      </PageHead>
      {!read ? (
        <div className="grid h-40 place-items-center">
          <Spinner />
        </div>
      ) : isEmpty ? (
        <div data-fan="" className="contents">
          <Empty of="page" lead={<Fan cards={CARDS} />} title="Add your first provider">
            {add}
          </Empty>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-4 pt-7">
            {need.length > 0 && (
              <div role="list" aria-label="To fix" className="flex flex-col gap-2">
                {need.map((account) => (
                  <NeedCard key={account.id} account={account} several={of(account.provider).length > 1} />
                ))}
              </div>
            )}
            {on.map((provider) => (
              <ProviderTray key={provider.id} provider={provider} accounts={of(provider.id).filter(({ out }) => !out)} several={of(provider.id).length > 1} left={left} now={now} />
            ))}
          </div>
          {tokens.providers.length > 0 && (
            <section className="mt-8">
              <h2 className="mb-2.5 leading-5 font-medium text-t1">Tokens, last 30 days</h2>
              <Tokens use={tokens} />
            </section>
          )}
        </>
      )}
      <AddProvider open={adding} onClose={() => setAdding(false)} />
      <ProvidersLook />
    </Page>
  );
}
