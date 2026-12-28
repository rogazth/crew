import type { FilePlace } from "../../lib/filePlace";
import { failureText } from "../../lib/failure";
import { bringFile } from "../../state/bring";
import { isHere, machineName } from "../../state/machines";
import { say } from "./said";

/** A file of this window, or of a machine. */
type From = File | (FilePlace & { name: string });

/** One from the clipboard goes by a name nobody gave it. */
const nameOf = (file: From): string | undefined => (file instanceof File && (!file.lastModified || file.name === "image.png") ? undefined : file.name);

/** The paths of some files on a terminal's machine: those that are not on it go there first. Null when it was called off, or could not be: its page says so. */
export async function bringFiles(id: string, files: readonly From[], folders: readonly File[], envId: string): Promise<string[] | null> {
  if (folders.length > 0 && !(await isHere(envId))) {
    say(id, { problem: `Folders of this computer can’t go to ${machineName(envId)}` });
    return null;
  }
  const stop = new AbortController();
  // A small one is there before a word about it could be read.
  const slow = setTimeout(() => say(id, { bringing: { name: files.length === 1 ? files[0]!.name || "the file" : `${files.length} files`, stop: () => stop.abort() } }), 300);
  say(id, { problem: null });
  try {
    const paths: string[] = [];
    for (const file of files) paths.push(await bringFile(file, envId, { name: nameOf(file), signal: stop.signal }));
    return paths;
  } catch (failure) {
    if (!stop.signal.aborted) say(id, { problem: `Could not bring ${files.length === 1 ? files[0]!.name || "the file" : "the files"}. ${failureText(failure)}` });
    return null;
  } finally {
    clearTimeout(slow);
    say(id, { bringing: null });
  }
}
