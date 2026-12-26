import { fuzzyMatch } from "./fuzzy";
import type { DirEntry } from "./protocol";

/** At most this many folders are drawn: typing finds the rest. */
const SHOWN = 200;

/** What is typed over a folder's list: the folder to list, and what to find in it. A path, whole or from there, goes to its folder. */
export function aim(folder: string, typed: string): { folder: string; find: string } {
  const text = typed.trim();
  if (text === "~") return { folder: "~", find: "" };
  const cut = text.lastIndexOf("/");
  if (cut < 0) return { folder, find: text };
  const [path, find] = [text.slice(0, cut), text.slice(cut + 1)];
  if (/^[/~]/.test(text)) return { folder: path || "/", find };
  return { folder: `${folder === "/" ? "" : folder}/${path}`, find };
}

/** The folders that match, the best first; all of them for nothing typed, but for the hidden ones, which only a dot finds. */
export function foldersIn(entries: readonly DirEntry[], find: string): DirEntry[] {
  const seen = entries.filter((entry) => !entry.name.startsWith(".") || find.startsWith("."));
  if (!find) return seen.slice(0, SHOWN);
  return seen
    .flatMap((entry) => {
      const score = entry.name === find ? Infinity : fuzzyMatch(find, entry.name)?.score;
      return score === undefined ? [] : [{ entry, score }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, SHOWN)
    .map(({ entry }) => entry);
}

export type Step = { name: string; path: string };

/** The folders on the way to `path`, from the home it is in or the disk's root (`/`), itself the last. */
export function stepsTo(path: string, home: string | null): Step[] {
  const inHome = home !== null && home !== "/" && (path === home || path.startsWith(`${home}/`));
  const from = inHome ? home : "";
  const steps: Step[] = [{ name: inHome ? "Home" : "/", path: from || "/" }];
  let at = from;
  for (const name of path.slice(from.length).split("/").filter(Boolean)) {
    at += `/${name}`;
    steps.push({ name, path: at });
  }
  return steps;
}

/** The folder it is in; the root is in itself. */
export const parentOf = (path: string): string => path.replace(/\/[^/]*\/*$/, "") || "/";
