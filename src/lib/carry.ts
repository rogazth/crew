import { fileKey, isWithin, type FilePlace } from "./filePlace";
import { folderOf } from "./paths";

/** A file or a folder of a machine, as it is carried. `size`: null when nobody has said. `library`: its id there, for one that is in the library.
 *  `at`: when it came, or null, for one whose picture is on the page already. */
export type Carried = FilePlace & { name: string; size: number | null; folder: boolean; library?: string; at?: number | null };

/** What the window and Electron's main say to each other of it. */
export const CARRY = { ready: "carry:ready", start: "carry:start", stop: "carry:stop", save: "carry:save", progress: "carry:progress" } as const;

/** `here`: it is on the computer the window is on, and goes as it is. */
export type CarryAsk = { id: string; files: { envId: string; path: string; name: string; here: boolean }[] };
/** Where they are on this computer. `large`: more than a drag waits for. */
export type Ready = { paths: string[] } | { problem: "large" | "gone" | "away" | "disk" };
export type CarryProgress = { id: string; got: number; of: number };

/** Past this in all they are not copied from another machine by a drag. */
export const MOST_CARRIED = 200 * 1024 * 1024;

const isHidden = ({ name, path }: Carried) => name.startsWith(".") || path.split("/").at(-1)!.startsWith(".");

/** Why those of a machine that is not this computer can't leave it, whatever is waited; null when they can. `where`: what it is called. */
export function cantLeave(things: readonly Carried[], where: string): string | null {
  if (things.some(({ folder }) => folder)) return `Folders can’t leave ${where}`;
  if (things.some(isHidden)) return `Hidden files can’t leave ${where}`;
  if (things.reduce((all, { size }) => all + (size ?? 0), 0) > MOST_CARRIED) return LARGE;
  return null;
}
export const LARGE = "Too large to drag";

/** Why these can't go in that folder: it is one of them, or inside one, or they are there already. Null when they can. */
export function cantGoInto(things: readonly Carried[], folder: FilePlace): "same" | "itself" | null {
  const on = things.filter(({ envId }) => envId === folder.envId);
  if (on.some((thing) => thing.folder && (fileKey(thing) === fileKey(folder) || isWithin(thing.path, folder.path)))) return "itself";
  return on.length === things.length && things.every(({ path }) => folderOf(path) === folder.path) ? "same" : null;
}

/** What several are called together. */
export const namesOf = (things: readonly { name: string; folder?: boolean }[]): string => {
  if (things.length === 1) return things[0]!.name;
  const folders = things.filter(({ folder }) => folder).length;
  return `${things.length} ${folders === things.length ? "folders" : folders > 0 ? "things" : "files"}`;
};
