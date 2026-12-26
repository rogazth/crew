import type { SearchRow } from "../../lib/searchRows";
import { openFile } from "../../state/fileTabs";
import { endPeek } from "../../state/frame";
import { changeLook, lookOf, pickKind, useSearch } from "../../state/search";
import { useSessions } from "../../state/sessions";
import { openSession, type TabSide } from "../../state/tabs";
import { showMessage } from "../../state/transcripts";
import { activateWorkspace, useWorkspaces } from "../../state/workspaces";

function openChat(workspaceId: string, id: string, side: TabSide) {
  const of = useSessions.getState().rows[id]?.workspaceId ?? workspaceId;
  if (of !== useWorkspaces.getState().activeId) {
    activateWorkspace(of);
    endPeek();
  }
  openSession(of, id, of === workspaceId ? side : undefined);
}

/** Opens what a row says, on the side the search is not on: what was found stays there. `keep`: a file that stays when the next one opens. */
export function openRow(workspaceId: string, from: TabSide, row: SearchRow, keep: boolean) {
  const side = from === "middle" ? "right" : "middle";
  changeLook(workspaceId, { lit: row.key });
  if (row.is === "chat") openChat(workspaceId, row.chat, side);
  if (row.is === "said") {
    openChat(workspaceId, row.hit.sessionId, side);
    showMessage(row.hit.sessionId, row.hit.pos);
  }
  if (row.is === "file") openFile(workspaceId, { envId: row.file.envId, path: row.file.path, side, keep });
  if (row.is === "line") openFile(workspaceId, { envId: row.file.envId, path: row.file.path, line: row.line.line, column: (row.line.ranges[0]?.[0] ?? 0) + 1, side, keep });
  if (row.is === "rest") changeLook(workspaceId, { open: { ...lookOf(useSearch.getState(), workspaceId).open, [row.group]: true } });
  if (row.is === "all") pickKind(workspaceId, row.of);
}
