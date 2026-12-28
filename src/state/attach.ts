import { envOfSession } from "../lib/client/registry";
import type { Carried } from "../lib/carry";
import { pathForFile } from "../lib/host";
import { attachFiles, attachPlaces } from "./draftFiles";
import { isHere, machineName } from "./machines";

/** Why what is carried can't go with a message there: a folder is only named, so it has to be on the chat's machine. */
export function cantAttach(sessionId: string, things: readonly Carried[]): string | null {
  const envId = envOfSession(sessionId);
  const far = things.find((thing) => thing.folder && thing.envId !== envId);
  return far ? `Folders of ${machineName(far.envId)} can’t be attached to a chat on ${machineName(envId)}` : null;
}

export const attachThings = (sessionId: string, things: readonly Carried[]) => attachPlaces(sessionId, things);

/** What came from outside the app. `refuse`: there are folders among it, and the chat is on another machine, which could not read them. */
export async function attachBrought(sessionId: string, { files, folders }: { files: readonly File[]; folders: readonly File[] }, refuse: (why: string) => void) {
  if (files.length > 0) attachFiles(sessionId, files);
  if (folders.length === 0) return;
  const envId = envOfSession(sessionId);
  if (!(await isHere(envId))) return refuse(`Folders of this computer can’t be attached to a chat on ${machineName(envId)}. Drop the files in them instead`);
  attachPlaces(sessionId, folders.map((folder) => ({ envId, path: pathForFile(folder), name: folder.name, size: 0, folder: true })));
}
