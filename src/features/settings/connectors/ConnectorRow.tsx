import { AppRow } from "../../../kit/AppRow";
import { ButtonGroup, GroupButton } from "../../../kit/ButtonGroup";
import { ConnectorLogo } from "../../../kit/ConnectorLogo";
import { Icon } from "../../../kit/Icon";
import { accountsIn, placeOf, standingOf, wanting, type Entry } from "../../../lib/connectorEntries";
import { flowOfAccount, useFlows } from "../../../state/connecting";
import { goInSettings } from "../../../state/settings";
import { ConnectButton } from "./ConnectButton";
import { useHeld } from "./held";
import { Going, Mend, SPOT } from "./RowEnd";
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

/** The one thing to do with it now. */
function End({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  const was = useHeld((held) => held[entry.key]);
  const wants = wanting(entry.connector);
  const at = placeOf(entry);
  if (wants) return <Mend account={wants} name={entry.name} />;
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
