import { client } from "../lib/client";
import type { Carried } from "../lib/carry";
import { pathIn } from "../lib/libraryFolders";
import type { FolderEntry } from "../lib/protocol";

/** What is in a folder and those inside it. `folder`: the names down to it, its own the first. */
export type Inside<From> = { folder: string; file: From };

/** More than this is a project, or a disk, and not something to put in order by hand. */
const MOST = 500;
export class TooMany extends Error {}

/** Goes through folders, by whatever tells what is in one. What is hidden stays out: nobody sees that it is there. */
async function walk<At, From>(start: { at: At; name: string }, read: (at: At) => Promise<{ name: string; into: At | null; file: () => Promise<From> }[]>): Promise<Inside<From>[]> {
  const all: Inside<From>[] = [];
  const next = [{ at: start.at, folder: start.name }];
  for (const { at, folder } of next)
    for (const { name, into, file } of await read(at)) {
      if (name.startsWith(".")) continue;
      if (into !== null) next.push({ at: into, folder: pathIn(folder, name) });
      else all.push({ folder, file: await file() });
      if (all.length + next.length > MOST) throw new TooMany(`${start.name} has more than ${MOST} files`);
    }
  return all;
}

/** One of this computer, dropped on the window. */
export const inDropped = (tree: FileSystemDirectoryEntry) =>
  walk<FileSystemDirectoryEntry, File>({ at: tree, name: tree.name }, async (at) => {
    const reader = at.createReader();
    const entries: FileSystemEntry[] = [];
    // It says some of them at a time.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
      if (some.length === 0) break;
      entries.push(...some);
    }
    return entries.map((entry) => ({ name: entry.name, into: entry.isDirectory ? (entry as FileSystemDirectoryEntry) : null, file: () => new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail)) }));
  });

/** One of a machine. */
export const inCarried = ({ envId, path, name }: Carried) =>
  walk<string, Carried>({ at: path, name }, async (at) => {
    const entries = await client.request<FolderEntry[]>("list_folder", { path: at }, envId);
    return entries.filter(({ ignored }) => !ignored).map((entry) => ({ name: entry.name, into: entry.dir ? entry.path : null, file: async () => ({ envId, path: entry.path, name: entry.name, size: null, folder: false }) }));
  });
