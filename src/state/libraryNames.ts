import { client } from "../lib/client";
import { hasWords } from "../lib/memory";
import type { WorkspaceLibrary } from "../lib/libraryContract";
import type { ProjectFile } from "../lib/protocol";

/** The files of a workspace's library with that name, on a machine. None when its Crew is older and does not say. */
export async function libraryNamed(workspaceId: string, envId: string, words: string, most: number): Promise<ProjectFile[]> {
  const asked = client.request<WorkspaceLibrary>("library_workspace", { workspaceId, limit: most * 2, query: words }, envId);
  const { files } = await asked.catch(() => ({ files: [] }));
  // It answers to who sent them, too.
  return files.filter(({ name, missing }) => !missing && hasWords(name, words)).slice(0, most).map(({ name, path }) => ({ name, path, relative: `Library/${name}` }));
}
