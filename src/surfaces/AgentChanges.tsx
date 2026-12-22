// "Changes made by agents" in a workspace's settings: what bots and sessions changed of what everyone in it shares
// (its description, rules and icon), on any machine, and the way back (`crew_core::central_changes`). Central keeps the
// list, so with it off there is nothing to show but that.
import { useEffect, useState } from "react";
import { Button } from "../chrome/kit";
import { Section } from "../chrome/SettingsSection";
import { useEnvStates } from "../hooks/useEnvLinks";
import { useNow } from "../hooks/useNow";
import { client } from "../lib/client";
import type { WorkspaceChange, WorkspaceChanged, WorkspaceChangeKind } from "../lib/protocol";
import { reloader } from "../lib/reloader";
import { agentChanges, changesOff, undoChange } from "../lib/sharedWorkspaces";
import { ago } from "../lib/time";

const DID: Record<WorkspaceChangeKind, string> = {
  description: "Changed the description",
  ruleAdd: "Added a rule",
  ruleEdit: "Changed a rule",
  ruleRemove: "Removed a rule",
  icon: "Changed the icon",
};
/** Shown at first: the last ones are the ones to look at. */
const FIRST = 4;

export function AgentChanges({ workspaceId }: { workspaceId: string }) {
  const [changes, setChanges] = useState<WorkspaceChange[]>([]);
  const [whole, setWhole] = useState(false);
  const now = useNow(60_000);
  // Its machines name who made each one, and Central's coming back is when to read again.
  const several = useEnvStates().length > 1;
  const off = changesOff(workspaceId);
  useEffect(() => {
    if (off) return;
    // A daemon from before it kept them has none to show.
    const { load, stop } = reloader(() => agentChanges(workspaceId), { loaded: setChanges, failed: () => {} });
    load();
    const offChanged = client.on("workspace-changed", (payload) => {
      if ((payload as WorkspaceChanged).workspaceId === workspaceId) load();
    });
    return () => {
      stop();
      offChanged();
    };
  }, [workspaceId, off]);

  if (off && changes.length === 0)
    return (
      <Section title="Changes made by agents">
        <p data-empty className="rounded-xl bg-card px-4 py-3.5 text-[13px] text-text-muted">
          Turn on {off} to see them.
        </p>
      </Section>
    );
  if (changes.length === 0) return null;
  const shown = whole ? changes : changes.slice(0, FIRST);
  return (
    <Section title="Changes made by agents">
      <ul aria-label="Changes made by agents" className="rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
        {shown.map((change) => (
          <ChangeRow
            key={change.id}
            change={change}
            machine={several ? change.machine : null}
            now={now}
            onUndo={off ? null : () => undoChange(workspaceId, change.id)}
          />
        ))}
        {changes.length > shown.length && (
          <li>
            <button
              type="button"
              onClick={() => setWhole(true)}
              className="flex h-10 w-full items-center rounded text-[13px] font-medium text-text-muted outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50"
            >
              Show {changes.length - shown.length} more
            </button>
          </li>
        )}
      </ul>
    </Section>
  );
}

function ChangeRow({ change, machine, now, onUndo }: { change: WorkspaceChange; machine: string | null; now: number; onUndo: (() => Promise<unknown>) | null }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { text, before } = change;
  const undo = () => {
    if (!onUndo) return;
    setBusy(true);
    setError(null);
    onUndo()
      .catch((failure) => setError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setBusy(false));
  };
  const line = text ?? before;
  return (
    <li data-change={change.kind} className="flex items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-[18px] font-medium">{DID[change.kind]}</p>
        {line && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="mt-0.5 block w-full rounded text-left text-[13px] leading-[18px] break-words outline-none focus-visible:ring-2 focus-visible:ring-focus/50"
          >
            {/* What it replaced, struck through: at rest only for what is gone, the rest once opened. */}
            {before && (open || text === null) && (
              <span className={`block text-text-muted line-through decoration-text-muted/50 ${open ? "whitespace-pre-wrap" : "line-clamp-2"}`}>{before}</span>
            )}
            {text && <span className={open ? "block whitespace-pre-wrap" : "line-clamp-2"}>{text}</span>}
          </button>
        )}
        <p className="mt-1 flex min-w-0 gap-2 text-[12px] leading-4 text-text-muted">
          <span className="truncate" title={change.who}>
            {change.who}
          </span>
          {machine && <span className="max-w-[45%] shrink-0 truncate">on {machine}</span>}
          <span className="shrink-0 tabular-nums">{ago(change.at, now)}</span>
        </p>
        {error && (
          <p role="alert" className="mt-1 text-[12px] leading-4 text-danger">
            {error}
          </p>
        )}
      </div>
      {change.undone ? (
        <span className="shrink-0 text-[12px] leading-[18px] text-text-muted">Undone</span>
      ) : change.undoable && onUndo ? (
        <Button size="sm" variant="ghost" loading={busy} onClick={undo}>
          Undo
        </Button>
      ) : null}
    </li>
  );
}
