import type { LibraryFolder } from "./libraryContract";

/** A folder of the person's in a library: its path of names, `Quotes/2026`. `on`: the machines that have it. */
export type Folder = LibraryFolder & { on: readonly string[] };

/** How crewd compares paths (`spelled` in library.rs): neither case nor how an accent is written tells two apart. */
export const folderKey = (path: string): string => path.toLowerCase().normalize("NFC");

export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** The one it is in; empty for one that is in no other. */
export const holderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const pathIn = (holder: string, name: string): string => (holder ? `${holder}/${name}` : name);

/** Whether it is that folder, or somewhere inside it. */
export const isUnder = (path: string, folder: string): boolean => `${folderKey(path)}/`.startsWith(`${folderKey(folder)}/`);

/** Where a path is once `from` is `to`: it may be inside it. */
export const followed = (path: string, from: string, to: string): string => (isUnder(path, from) ? pathIn(to, path.split("/").slice(from.split("/").length).join("/")).replace(/\/$/, "") : path);

/** The folders of several machines as one list: each once, by its key, after the one it is in, and by name. */
export function joined(machines: readonly { envId: string; folders: readonly LibraryFolder[] }[]): Folder[] {
  const all = new Map<string, Folder>();
  for (const { envId, folders } of machines)
    for (const folder of folders) {
      const held = all.get(folder.key);
      const lastAt = Math.max(held?.lastAt ?? 0, folder.lastAt ?? 0);
      all.set(folder.key, { ...(held ?? folder), files: (held?.files ?? 0) + folder.files, ...(lastAt > 0 && { lastAt }), on: [...(held?.on ?? []), envId] });
    }
  const names = new Map([...all.values()].map((folder) => [folder, folder.path.split("/")]));
  return [...all.values()].toSorted((a, b) => byNames(names.get(a)!, names.get(b)!));
}

const { compare } = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
function byNames(a: readonly string[], b: readonly string[]): number {
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    const by = compare(a[at]!, b[at]!) || Number(folderKey(a[at]!) > folderKey(b[at]!)) - Number(folderKey(a[at]!) < folderKey(b[at]!));
    if (by !== 0) return by;
  }
  return a.length - b.length;
}

/** Those right in one, or in none. */
export const foldersIn = (folders: readonly Folder[], holder: string): Folder[] => folders.filter(({ path }) => folderKey(holderOf(path)) === folderKey(holder));
export const folderAt = (folders: readonly Folder[], path: string): Folder | undefined => folders.find(({ key }) => key === folderKey(path));

/** Why a folder can't be called that in `holder`; null when it can. `now`: what it is called, which it may be spelled another way of. */
export function wrongName(folders: readonly Folder[], holder: string, name: string, now?: string): string | null {
  if (name.includes("/")) return "No / in a name";
  if (name === "." || name === "..") return "It can’t be called that";
  const path = pathIn(holder, name);
  if (folderAt(folders, path) && folderKey(path) !== folderKey(now ?? "")) return "That name is taken";
  return null;
}

/** Where a folder can go: not into itself, nor where it is. */
export const canHold = (holder: string, folder: string): boolean => !isUnder(holder, folder) && folderKey(holderOf(folder)) !== folderKey(holder);

const DAY = 86_400_000;
/** It is said of a file only this close to its end. */
const NEAR = 3 * DAY;
const day = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** When a file that nobody keeps goes, once that is near. */
export function goesSoon(expiresAt: number | undefined, now = Date.now()): string | null {
  if (expiresAt === undefined || expiresAt - now > NEAR) return null;
  const days = Math.round((day(expiresAt) - day(now)) / DAY);
  return days <= 0 ? "Deleted today" : days === 1 ? "Deleted tomorrow" : `Deleted in ${days} days`;
}
