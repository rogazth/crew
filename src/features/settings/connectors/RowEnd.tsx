import { Button } from "../../../kit/Button";
import { IconButton } from "../../../kit/IconButton";
import { Spinner } from "../../../kit/Signal";
import { standingOf } from "../../../lib/connectorEntries";
import type { ConnectorAccount } from "../../../lib/protocol";
import { leave, openPageAgain } from "../../../state/connecting";
import { reachAgain } from "../../../state/connectorAccounts";
import { signInHere } from "./held";
import { useAsync } from "./useAsync";

export const SPOT = "grid size-7 place-items-center";

/** What can be done while it is being connected. */
export function Going({ flowKey, stage, name, onOpen }: { flowKey: string; stage: "opening" | "waiting" | "landing" | "key"; name: string; onOpen: () => void }) {
  if (stage === "key")
    return (
      <Button small onClick={onOpen}>
        Add key
      </Button>
    );
  if (stage !== "waiting")
    return (
      <span className={SPOT}>
        <Spinner />
      </span>
    );
  return (
    <>
      <IconButton icon="external" label={`Open the page of ${name} again`} onClick={() => openPageAgain(flowKey)} />
      <IconButton icon="x" label={`Cancel ${name}`} onClick={() => leave(flowKey)} />
    </>
  );
}

/** What an account that wants the person asks of them. */
export function Mend({ account, name }: { account: ConnectorAccount; name: string }) {
  const [busy, reach] = useAsync(reachAgain);
  return standingOf(account) === "out" ? (
    <Button small aria-label={`Sign in to ${name}`} onClick={() => signInHere(account)}>
      Sign in
    </Button>
  ) : (
    <Button small busy={busy} aria-label={`Try ${name} again`} onClick={() => void reach(account)}>
      Try again
    </Button>
  );
}
