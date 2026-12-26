import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession, workspaceOn } from "../lib/client/registry";
import type { CommandCatalog, CommandEntry, CommandsChanged } from "../lib/protocol";
import type { ProjectFile } from "../lib/types";
import { useSessions } from "./sessions";

/** What each chat's provider can run after a slash, once it has said. */
export const useCommands = create<Record<string, CommandEntry[]>>()(() => ({}));

let listening = false;

/** Asks for a chat's commands. crewd answers with what it holds, and says by itself when that changes. */
export async function readCommands(sessionId: string) {
  if (!listening) {
    listening = true;
    client.on("commands-changed", (payload) => {
      const { sessionId, catalog } = payload as CommandsChanged;
      if (useCommands.getState()[sessionId]) useCommands.setState({ [sessionId]: catalog.entries });
    });
  }
  // A machine with an older crewd has none to offer.
  const catalog = await client.request<CommandCatalog>("commands_list", { sessionId }).catch(() => null);
  useCommands.setState((held) => ({ [sessionId]: catalog?.entries ?? held[sessionId] ?? [] }));
}

export async function commandsOf(sessionId: string): Promise<CommandEntry[]> {
  if (!useCommands.getState()[sessionId]?.length) await readCommands(sessionId);
  return useCommands.getState()[sessionId] ?? [];
}

/** The files a chat can be given by name, by the folder it works in. */
export const useProjectFiles = create<Record<string, ProjectFile[]>>()(() => ({}));

/** The folder a chat works in, on its machine. */
export function folderOf(sessionId: string): { env: string; cwd: string } | null {
  const row = useSessions.getState().rows[sessionId];
  if (!row) return null;
  const env = envOfSession(sessionId);
  const workspace = workspaceOn(row.workspaceId, env);
  const cwd = row.worktree ?? row.folder ?? (workspace?.root || workspace?.path);
  return cwd ? { env, cwd } : null;
}

export function filesKey(sessionId: string): string {
  const { env = "", cwd = "" } = folderOf(sessionId) ?? {};
  return `${env}\0${cwd}`;
}

/** Reads them again each time they are asked for: what is on screen stays until they come. */
export async function readProjectFiles(sessionId: string) {
  const folder = folderOf(sessionId);
  const files = folder && (await client.request<ProjectFile[]>("list_project_files", { cwd: folder.cwd }, folder.env).catch(() => null));
  const key = filesKey(sessionId);
  useProjectFiles.setState((held) => ({ [key]: files ?? held[key] ?? [] }));
}
