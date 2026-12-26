import { useState, type RefObject } from "react";
import { Button } from "../../kit/Button";
import { Checkbox } from "../../kit/Checkbox";
import { PopCard } from "../../kit/PopCard";
import { browserHost } from "../../lib/host";
import { clearVisits } from "../../state/visits";

const PARTS = [
  { id: "visits", name: "History" },
  { id: "sites", name: "Sign-ins and what sites keep" },
  { id: "cache", name: "Files kept to load faster" },
] as const;
type Part = (typeof PARTS)[number]["id"];

/** Which of what the browser keeps goes. What each site may use stays: it is a decision, and has its own place. */
export function ClearCard({ anchor, onDone }: { anchor: RefObject<HTMLElement | null>; onDone: () => void }) {
  const [parts, setParts] = useState<Record<Part, boolean>>({ visits: true, sites: false, cache: true });
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const clear = async () => {
    setState("busy");
    try {
      await Promise.all([parts.visits && clearVisits(), browserHost()?.clearData?.({ sites: parts.sites, cache: parts.cache })]);
      onDone();
    } catch {
      setState("failed");
    }
  };
  return (
    <PopCard label="Clear browsing data" align="end" anchor={anchor} className="w-72 gap-3 p-3">
      <strong className="leading-5 font-medium">Clear browsing data</strong>
      <div className="flex flex-col items-start gap-2.5">
        {PARTS.map(({ id, name }) => (
          <Checkbox key={id} on={parts[id]} onChange={(on) => setParts((held) => ({ ...held, [id]: on }))}>
            {name}
          </Checkbox>
        ))}
      </div>
      {state === "failed" && (
        <p role="alert" className="text-label text-bad">
          Could not clear all of it
        </p>
      )}
      <footer className="flex justify-end gap-2">
        <Button small look="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button small look="main" busy={state === "busy"} disabled={!Object.values(parts).some(Boolean)} onClick={() => void clear()}>
          Clear
        </Button>
      </footer>
    </PopCard>
  );
}
