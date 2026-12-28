import { Button } from "../../../kit/Button";
import { providerName } from "../../../lib/models";
import { hasSeveral, useProviders } from "../../../state/providerAccounts";

/** Signs in to one more account of a provider that can have it. It is beside the first of those it has. */
export function AddAccount({ provider }: { provider: string }) {
  const ways = useProviders((state) => state.ways)!;
  const goes = useProviders((state) => provider in state.flows);
  const way = ways.waysOf(provider)[0];
  if (!hasSeveral(provider) || !way) return null;
  return (
    <Button small look="quiet" icon="plus" aria-label={`Add account to ${providerName(provider)}`} disabled={goes} onClick={() => ways.signIn({ provider }, way)}>
      Add account
    </Button>
  );
}
