import { envOfSession, workspaceOn } from "../lib/client/registry";
import { spotsOf } from "../lib/fileRefs";
import { folderOf } from "./composerCommands";
import { homeOn } from "./machines";
import { useSessions } from "./sessions";
import { chatOf } from "./transcripts";

/** The files a chat's own tools read and wrote. */
function* touchedIn(sessionId: string): Iterable<string> {
  for (const { tool } of chatOf(sessionId).blocks.values()) if (tool?.detail?.kind === "file" || tool?.detail?.kind === "edit") yield tool.detail.path;
}

/** Where a file a chat writes of may be on its machine, the likeliest first. */
export function spotsIn(sessionId: string, path: string): { envId: string; spots: string[] } {
  const envId = envOfSession(sessionId);
  const row = useSessions.getState().rows[sessionId];
  const cwd = folderOf(sessionId)?.cwd ?? null;
  const workspace = row && workspaceOn(row.workspaceId, envId);
  // Its repositories are in the workspace's own folder, and nowhere else it may work in.
  const repos = workspace?.root && cwd === workspace.root ? (workspace.repos ?? []).map(({ name }) => name) : [];
  return { envId, spots: spotsOf(path, { cwd, home: homeOn(envId), repos, touched: path.startsWith("/") ? [] : touchedIn(sessionId) }) };
}
