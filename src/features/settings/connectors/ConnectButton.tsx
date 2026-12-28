import { Popover } from "@base-ui/react/popover";
import { useState, type ReactElement } from "react";
import { Button } from "../../../kit/Button";
import { PopCard } from "../../../kit/PopCard";
import { Check } from "../../../kit/Menu";
import { ITEM } from "../../../kit/popup";
import { WorkspacePicker } from "../../../kit/WorkspacePicker";
import { offeredAccounts, type Entry } from "../../../lib/connectorEntries";
import { flipWorkspace } from "../../../lib/workspaceRows";
import { listNow } from "../../../state/connectorList";
import { useWorkspaceRows } from "../../../state/workspaceRows";
import { useWorkspaces } from "../../../state/workspaces";
import { placesAtFirst } from "./errand";
import { connectHere } from "./held";

type ConnectButtonProps = {
  entry: Entry;
  /** The button itself. */
  button: ReactElement<{ onClick?: () => void }>;
  /** What the card is called: what is about to be done. */
  label: string;
};

/** Connects an account, from a button. What has to be known first is asked once, in a card by it, with the usual answer ready; with nothing to ask it goes at once. */
export function ConnectButton({ entry, button, label }: ConnectButtonProps) {
  const [open, setOpen] = useState(false);
  const several = useWorkspaces((state) => state.list.length > 1);
  const { source } = entry;
  const { builtins, connectors } = listNow();
  const known = source.kind === "builtin" ? offeredAccounts(source.builtin, builtins, connectors) : [];
  const ask = several || known.length > 0;
  return (
    <Popover.Root open={open} onOpenChange={(next) => (ask ? setOpen(next) : next && connectHere(entry, { workspaces: null }))}>
      <Popover.Trigger render={button} />
      <PopCard label={label} align="end" className="w-64">
        <Asked key={String(open)} entry={entry} known={known} several={several} onDone={() => setOpen(false)} />
      </PopCard>
    </Popover.Root>
  );
}

const TITLE = "px-2.5 pt-1.5 pb-1 text-label text-t3";

function Asked({ entry, known, several, onDone }: { entry: Entry; known: readonly string[]; several: boolean; onDone: () => void }) {
  const rows = useWorkspaceRows();
  const [workspaces, setWorkspaces] = useState(placesAtFirst);
  const [who, setWho] = useState<string | null>(known[0] ?? null);
  return (
    <>
      {known.length > 0 && (
        <div role="radiogroup" aria-label="Account" className="flex flex-col pb-1">
          <span className={TITLE}>Account</span>
          {known.map((one) => (
            <Who key={one} name={one} on={who === one} onPick={() => setWho(one)} />
          ))}
          <Who name="Another account" on={who === null} onPick={() => setWho(null)} />
        </div>
      )}
      {several && (
        <>
          {/* Alone in the card, its rows say what they are. */}
          {known.length > 0 && <span className={TITLE}>Workspaces</span>}
          <WorkspacePicker several all workspaces={rows} chosen={workspaces} onPick={(id) => setWorkspaces(flipWorkspace(workspaces, id, rows))} />
        </>
      )}
      <div className="flex justify-end p-1.5 pt-2">
        <Button
          small
          look="main"
          disabled={workspaces?.length === 0}
          onClick={() => {
            onDone();
            connectHere(entry, { workspaces, loginHint: who });
          }}
        >
          Continue
        </Button>
      </div>
    </>
  );
}

/** One of the accounts to sign in with. */
function Who({ name, on, onPick }: { name: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`${ITEM} transition-colors duration-120 hover:bg-hover`} onClick={onPick}>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <Check on={on} />
    </button>
  );
}
