import { Button } from "../../../kit/Button";
import { providerName } from "../../../lib/models";
import { flowKeyOf, useProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { AccountMore } from "./AccountMore";
import { AccountName } from "./AccountName";
import { ProviderTile } from "./ProviderTile";
import { SignInState } from "./SignInState";

/** An account that no agent can use until the person signs in to it again. */
export function NeedCard({ account, several }: { account: ProviderAccount; several: boolean }) {
  const { id, provider, who, plan, way, isDefault } = account;
  const flowKey = flowKeyOf({ provider, accountId: id });
  const goes = useProviders((state) => flowKey in state.flows);
  const ways = useProviders((state) => state.ways)!;
  const name = providerName(provider);
  return (
    <div role="listitem" className="flex flex-col gap-3 rounded-r3 bg-card py-3 pr-3 pl-3.5 shadow-lift">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 [&_button]:[--card:var(--raised)]">
        <ProviderTile id={provider} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium text-t1">{name}</span>
          {who && (
            <span className="min-w-0 text-label">
              <AccountName who={who} plan={plan} isDefault={isDefault && several} />
            </span>
          )}
        </span>
        <span className="flex flex-none items-center gap-1">
          {!goes && (
            <Button small aria-label={`Sign in to ${name} again`} onClick={() => ways.signIn({ provider, accountId: id }, way)}>
              Sign in again
            </Button>
          )}
          <AccountMore account={account} several={several} />
        </span>
      </div>
      {goes && (
        <div className="[--card:var(--raised)]">
          <SignInState flowKey={flowKey} name={name} />
        </div>
      )}
    </div>
  );
}
