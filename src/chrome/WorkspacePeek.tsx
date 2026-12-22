import { createPortal } from "react-dom";
import { EnvGlyph } from "./EnvBits";
import { Kbd } from "./Kbd";
import { StatusDot } from "./StatusDot";
import { useWorkspacePlaces } from "../hooks/useEnvLinks";
import { useLiveSessions } from "../hooks/useOff";
import { LOCAL } from "../lib/client/registry";
import { STATUS_ORDER, statusLabel } from "../lib/status";
import type { Session, SessionStatus, Workspace } from "../lib/types";
import { workspaceMark } from "../lib/workspaces";

/** Where the card hangs: beside the mark, its top on the mark's. */
export type WorkspacePeekAnchor = { left: number; top: number };

/** The machines the card has room for. */
const PEEKED = 4;

/** A rail mark held under the pointer: which workspace it is, where its folder is, and on which machines. */
export function WorkspacePeek({
  workspace,
  sessions,
  keys,
  anchor,
}: {
  workspace: Workspace;
  sessions: Session[];
  keys: string;
  anchor: WorkspacePeekAnchor;
}) {
  return createPortal(
    <div
      role="tooltip"
      data-workspace-peek={workspace.id}
      style={{ left: anchor.left, top: anchor.top }}
      className="pointer-events-none fixed z-50 flex w-[280px] flex-col gap-2.5 rounded-float bg-surface p-3 text-text shadow-float"
    >
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-[11px] font-semibold tracking-wide text-inverse">
          {workspaceMark(workspace.name)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span className="truncate font-semibold">{workspace.name}</span>
            {keys && <Kbd keys={keys} className="ml-auto shrink-0" />}
          </span>
          {workspace.path && (
            <span className="truncate text-left font-mono text-[11.5px] text-text-muted" dir="rtl">
              {/* rtl keeps the folder's own name in sight when the path is long; the mark forces it back to ltr text. */}
              {`\u200E${workspace.path}`}
            </span>
          )}
        </div>
      </div>

      <Machines workspaceId={workspace.id} />

      <Tally sessions={sessions} />
    </div>,
    document.body,
  );
}

/** The machines that have the workspace, once one of them is not this Mac. */
function Machines({ workspaceId }: { workspaceId: string }) {
  const places = useWorkspacePlaces(workspaceId);
  if (places.every(({ link }) => link?.id === LOCAL)) return null;
  const shown = places.length > PEEKED ? places.slice(0, PEEKED - 1) : places;
  return (
    <div data-peek-machines className="flex flex-col gap-1.5 border-t border-hairline pt-2.5 text-[12px]">
      {shown.map(({ key, name, link }) => (
        <div key={key} className="flex min-w-0 items-center gap-2">
          <EnvGlyph remote={link?.id !== LOCAL} className="size-3.5" />
          <span className="min-w-0 truncate">{name}</span>
        </div>
      ))}
      {places.length > shown.length && <span className="pl-5.5 text-text-muted">{places.length - shown.length} more</span>}
    </div>
  );
}

/** How many sessions the workspace has, and how many of them are up to something. */
function Tally({ sessions }: { sessions: Session[] }) {
  const live = useLiveSessions(sessions);
  const counts = new Map<SessionStatus, number>();
  for (const session of live) counts.set(session.status, (counts.get(session.status) ?? 0) + 1);
  const busy = STATUS_ORDER.filter((status) => status !== "idle" && counts.has(status));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-muted">
      <span className="tabular-nums">
        {sessions.length === 0 ? "No sessions" : `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`}
      </span>
      {busy.map((status) => (
        <span key={status} className="flex items-center gap-1 tabular-nums">
          <StatusDot status={status} className="size-3" />
          {counts.get(status)} {statusLabel(status).toLowerCase()}
        </span>
      ))}
    </div>
  );
}
