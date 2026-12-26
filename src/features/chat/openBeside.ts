import { envOfSession } from "../../lib/client/registry";
import type { FileRef } from "../../lib/fileRefs";
import { besideChat, openFile } from "../../state/fileTabs";
import { useSessions } from "../../state/sessions";

/** Opens a file of a chat's machine, beside the chat. */
export function openBeside(sessionId: string, path: string, { line, column }: Omit<FileRef, "path"> = {}) {
  const workspaceId = useSessions.getState().rows[sessionId]?.workspaceId;
  if (workspaceId) openFile(workspaceId, { envId: envOfSession(sessionId), path, line, column, side: besideChat(workspaceId, sessionId) });
}
