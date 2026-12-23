import { pathExists } from "./api";

/**
 * Files Crew holds last 30 days (`library::KEEP` in crew-core) unless they
 * are kept, so a chat outlives some of what it shows. A file that went that
 * way is said calmly; one of the person's own that is no longer where it was
 * is another matter, and Crew did not touch it.
 */

/** Whether the machine says nothing is at `path` anymore. A folder that is there is not gone: one can be attached too. */
export async function hasGone(path: string, env: string): Promise<boolean> {
  return !(await pathExists(path, env));
}

/** Whether a read failed because the file isn't there: the daemon's words are Rust's. */
export function isGone(error: unknown): boolean {
  return /no such file|os error 2\b/i.test(error instanceof Error ? error.message : String(error));
}

/** Where Crew holds files: a workspace's library and screenshots, what tools showed, and what was pasted or uploaded. */
const HELD = [
  /\/\.crew\/(?:library|screenshots)\//,
  /\/media\/(?:files\/)?[0-9a-f]{32}[./]/,
  /\/tmp\/files\//,
];

/** Whether the file at `path` was Crew's to clear. */
export function heldByCrew(path: string): boolean {
  return HELD.some((place) => place.test(path));
}

/** What stands in for a file that is gone: a word for a small card, a line for a box, and the whole of it for a viewer. */
export function goneText(path: string, what: "image" | "file" = "file"): { label: string; line: string; reason: string } {
  return heldByCrew(path)
    ? { label: "Expired", line: `This ${what} expired`, reason: "Files in a chat are cleared after 30 days, unless they are kept." }
    : { label: "Not found", line: `This ${what} was moved or deleted`, reason: "It isn't where it was when it was shared." };
}

/** What names a file's card or image: its name, and that it is gone once it is. */
export function titleOf(file: { name: string; path: string }, gone: boolean): string {
  return gone ? `${file.name}: ${goneText(file.path).label.toLowerCase()}` : file.name;
}
