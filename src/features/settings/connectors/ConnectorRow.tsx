import { AppRow } from "../../../kit/AppRow";
import { Button } from "../../../kit/Button";
import { ButtonGroup, GroupButton } from "../../../kit/ButtonGroup";
import { Icon } from "../../../kit/Icon";
import { IconButton } from "../../../kit/IconButton";
import { Spinner } from "../../../kit/Signal";
import { accountsIn, placeOf, standingOf, wanting, type Entry } from "../../../lib/connectorEntries";
import { reachAgain } from "../../../state/connectorAccounts";
import { flowOfAccount, leave, openPageAgain, useFlows } from "../../../state/connecting";
import { goInSettings } from "../../../state/settings";
import { useAsync } from "./useAsync";
import { ConnectButton } from "./ConnectButton";
import { ConnectorLogo } from "./ConnectorLogo";
import { signInHere, useHeld } from "./held";
import { FLOW_WORDS, lineOf } from "./words";

/** A connector in the list, connected or not. */
export function ConnectorRow({ entry, from }: { entry: Entry; from: boolean }) {
  const wants = wanting(entry.connector);
  const flowKey = wants ? flowOfAccount(wants.id) : entry.key;
  const flow = useFlows((flows) => flows[flowKey]);
  const open = () => goInSettings(entry.key);
  const bad = flow ? flow.stage === "failed" : accountsIn(entry.connector).some((account) => standingOf(account) === "failed");
  const failed = flow?.stage === "failed" ? (flow.problem ?? FLOW_WORDS.failed) : null;
  return (
    <AppRow logo={<ConnectorLogo name={entry.name} logo={entry.logo} />} name={entry.name} line={failed ?? (flow ? FLOW_WORDS[flow.stage] : lineOf(entry))} bad={bad} off={entry.unavailable !== null} from={from} onOpen={open}>
      {flow && flow.stage !== "failed" ? <Going flowKey={flowKey} stage={flow.stage} name={entry.name} onOpen={open} /> : <End entry={entry} onOpen={open} />}
    </AppRow>
  );
}

const SPOT = "grid size-7 place-items-center";

/** What can be done while it is being connected. */
function Going({ flowKey, stage, name, onOpen }: { flowKey: string; stage: "opening" | "waiting" | "landing" | "key"; name: string; onOpen: () => void }) {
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

/** The one thing to do with it now. */
function End({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  const was = useHeld((held) => held[entry.key]);
  const [busy, reach] = useAsync(reachAgain);
  const wants = wanting(entry.connector);
  const at = placeOf(entry);
  if (wants)
    return standingOf(wants) === "out" ? (
      <Button small aria-label={`Sign in to ${entry.name}`} onClick={() => signInHere(wants)}>
        Sign in
      </Button>
    ) : (
      <Button small busy={busy} aria-label={`Try ${entry.name} again`} onClick={() => void reach(wants)}>
        Try again
      </Button>
    );
  // Just done, and still where it was: it says so.
  if (at === "on")
    return (
      <span className={SPOT}>
        {was && was !== "on" ? (
          <span role="img" aria-label="Connected">
            <Icon name="check" size={16} className="text-t1" />
          </span>
        ) : (
          <Icon name="chevron-right" size={14} className="text-faint" />
        )}
      </span>
    );
  if (entry.unavailable) return null;
  const plus = <GroupButton icon="plus" label={`Connect ${entry.name}`} />;
  return (
    <ButtonGroup>
      {/* Someone else's is read about first. */}
      {entry.trusted ? <ConnectButton entry={entry} label={`Connect ${entry.name}`} button={plus} /> : <GroupButton icon="plus" label={`Connect ${entry.name}`} onClick={onOpen} />}
    </ButtonGroup>
  );
}
