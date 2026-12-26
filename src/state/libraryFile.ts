import { useEffect, useState, useSyncExternalStore } from "react";
import { client } from "../lib/client";
import { onWorkspacesChanged, subscribeLinks } from "../lib/client/registry";
import { isWithin, type FilePlace } from "../lib/filePlace";
import type { WorkspaceFile, WorkspaceLibrary } from "../lib/protocol";
import { fileOf } from "../lib/paths";
import { mainFolder } from "./fileRoots";

/** A file of a workspace's library, as its own tab needs it: it is told by where it is. */

function subscribe(hear: () => void): () => void {
  const stops = [subscribeLinks(hear), onWorkspacesChanged(hear)];
  return () => stops.forEach((stop) => stop());
}

export const useInLibrary = (workspaceId: string, { envId, path }: FilePlace): boolean =>
  useSyncExternalStore(subscribe, () => isWithin(`${mainFolder(workspaceId, envId)}/.crew/library`, path));

/** What its machine has of it. Null when it can't say: it is off, or its Crew is older. */
async function recordOf(workspaceId: string, { envId, path }: FilePlace): Promise<WorkspaceFile | null> {
  // The library finds by name, which a second file of one name does not have the number of.
  const query = fileOf(path).replace(/(?:-\d+)?(?:\.[^.]*)?$/, "");
  let before: string | undefined;
  do {
    const page = await client.request<WorkspaceLibrary>("library_workspace", { workspaceId, query, limit: 200, ...(before && { before }) }, envId);
    const found = page.files.find((file) => file.path === path);
    if (found) return found;
    before = page.next ?? undefined;
  } while (before);
  return null;
}

/** The record of a library file, asked for again when `again` changes. Only one that came in a chat has a way to it. */
export function useLibraryRecord(workspaceId: string, { envId, path }: FilePlace, inLibrary: boolean, again: unknown): (WorkspaceFile & { envId: string }) | null {
  const [record, setRecord] = useState<WorkspaceFile & { envId: string }>();
  useEffect(() => {
    if (!inLibrary) return;
    let left = false;
    recordOf(workspaceId, { envId, path }).then(
      (found) => left || setRecord(found ? { ...found, envId } : undefined),
      () => {},
    );
    return () => void (left = true);
  }, [workspaceId, envId, path, inLibrary, again]);
  return record?.path === path && record.sessionId ? record : null;
}
