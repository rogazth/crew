import { failureText } from "../../lib/failure";
import { pathForFile } from "../../lib/host";
import { extensionFor, fileSource, upload } from "../../lib/upload";
import { isHere } from "../../state/machines";
import { say } from "./said";

/** Where each file is on that machine: this one's are where they are, and the rest go there first. */
async function bringOne(file: File, envId: string, signal: AbortSignal): Promise<string> {
  const here = pathForFile(file);
  if (here && (await isHere(envId))) return here;
  // One from the clipboard goes by a name nobody gave it.
  const name = file.lastModified && file.name !== "image.png" ? file.name : undefined;
  return upload(fileSource(file), envId, extensionFor(file.name, file.type), undefined, signal, name);
}

/** The paths of some files on a terminal's machine. Null when it was called off, or could not be: its page says so. */
export async function bringFiles(id: string, files: readonly File[], envId: string): Promise<string[] | null> {
  const stop = new AbortController();
  // A small one is there before a word about it could be read.
  const slow = setTimeout(() => say(id, { bringing: { name: files.length === 1 ? files[0]!.name || "the file" : `${files.length} files`, stop: () => stop.abort() } }), 300);
  say(id, { problem: null });
  try {
    const paths: string[] = [];
    for (const file of files) paths.push(await bringOne(file, envId, stop.signal));
    return paths;
  } catch (failure) {
    if (!stop.signal.aborted) say(id, { problem: `Could not bring ${files.length === 1 ? files[0]!.name || "the file" : "the files"}. ${failureText(failure)}` });
    return null;
  } finally {
    clearTimeout(slow);
    say(id, { bringing: null });
  }
}
