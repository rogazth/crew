import { fuzzyMatch } from "./fuzzy";
import type { DirEntry } from "./protocol";

/** At most this many folders are drawn: typing finds the rest. */
export const SHOWN = 200;

/** A path with nothing left to work out: `..` is the folder before it, as in a terminal, and over the root there is only the root. `~` is the home alone
 *  or before a slash, and part of a name anywhere else. Without knowing the home, what starts there is left for the machine to say. */
export function plain(path: string, home: string | null): string {
  const whole = /^~(\/|$)/.test(path) && home !== null ? home + path.slice(1) : path;
  if (!whole.startsWith("/")) return whole;
  const names: string[] = [];
  for (const name of whole.split("/")) {
    if (name === "..") names.pop();
    else if (name && name !== ".") names.push(name);
  }
  return `/${names.join("/")}`;
}

/** What is typed over a folder's list: the folder to list, and what to find in it. A path, whole or from there, goes to its folder. */
export function aim(from: string, typed: string, home: string | null): { folder: string; find: string } {
  const folder = plain(from, home);
  const text = typed.trim();
  if (text === "~") return { folder: plain("~", home), find: "" };
  const cut = /(^|\/)\.\.$/.test(text) ? text.length : text.lastIndexOf("/");
  if (cut < 0) return { folder, find: text };
  const [path, find] = [text.slice(0, cut), text.slice(cut + 1)];
  return { folder: plain(text.startsWith("/") || /^~(\/|$)/.test(path) ? path || "/" : `${folder}/${path}`, home), find };
}

/** What is typed with its last name written whole, and gone into. Null: that name can't be typed as it is. */
export function complete(typed: string, name: string): string | null {
  const text = typed.trim();
  // Either is a folder already, written whole.
  const before = /(^|\/)\.\.$|^~$/.test(text) ? `${text}/` : text.slice(0, text.lastIndexOf("/") + 1);
  return /[\r\n]|^\s/.test(name) || (name === "~" && !before) ? null : `${before}${name}/`;
}

/** The folders that match, the best first; all of them for nothing typed, but for the hidden ones, which only a dot finds. */
export function foldersIn(entries: readonly DirEntry[], find: string): DirEntry[] {
  const seen = entries.filter((entry) => !entry.name.startsWith(".") || find.startsWith("."));
  if (!find) return seen;
  return seen
    .flatMap((entry) => {
      const score = entry.name === find ? Infinity : fuzzyMatch(find, entry.name)?.score;
      return score === undefined ? [] : [{ entry, score }];
    })
    .sort((a, b) => b.score - a.score)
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

/** Whether it is the home or holds it. Crew keeps its own folders there, so it can't be a workspace's: the machine says so too, but an older one. */
export const holdsHome = (path: string, home: string | null): boolean => path === "/" || (home !== null && (home === path || home.startsWith(`${path}/`)));
