import { Popover } from "@base-ui/react/popover";
import { useState, type ReactElement } from "react";
import { Button } from "../../../kit/Button";
import { PopCard } from "../../../kit/PopCard";
import { offeredAccounts, type Entry } from "../../../lib/connectorEntries";
import { listNow } from "../../../state/connectorList";
import { useWorkspaces } from "../../../state/workspaces";
import { placesAtFirst } from "./errand";
import { connectHere } from "./held";
import { Pick, WorkspacePicks } from "./WorkspacePicks";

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
  const [workspaces, setWorkspaces] = useState(placesAtFirst);
  const [who, setWho] = useState<string | null>(known[0] ?? null);
  return (
    <>
      {known.length > 0 && (
        <div role="radiogroup" aria-label="Account" className="flex flex-col pb-1">
          <span className={TITLE}>Account</span>
          {known.map((one) => (
            <Pick key={one} only name={one} on={who === one} onPick={() => setWho(one)} />
          ))}
          <Pick only name="Another account" on={who === null} onPick={() => setWho(null)} />
        </div>
      )}
      {several && (
        <>
          <span className={TITLE}>Workspaces</span>
          <WorkspacePicks value={workspaces} onChange={setWorkspaces} />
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
