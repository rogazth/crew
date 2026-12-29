import { Button } from "../../../kit/Button";
import { useProviders } from "../../../state/providerAccounts";
import { openSettings } from "../../../state/settings";

/** Where nobody is signed in to any there is nothing to spend, and this is where one is added. */
export const WayToProviders = () => useProviders(({ read, accounts }) => read && accounts.length === 0) && <Button onClick={() => openSettings("providers")}>Go to Providers</Button>;
