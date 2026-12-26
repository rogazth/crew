import type { FolderEntry } from "./protocol";

/** A line of the tree: an entry, how deep it is, and for a folder whether it is open. */
export type TreeRow = {
  entry: FolderEntry;
  depth: number;
  open: boolean;
  /** Open, and what is in it has yet to come. */
  waiting: boolean;
};

export type Listed = Readonly<Record<string, readonly FolderEntry[]>>;
export type Opened = Readonly<Record<string, true>>;

/** What shows: the entries of `root`, and under each open folder its own, as far as they are here. */
export function rowsOf(root: string, listed: Listed, opened: Opened): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (folder: string, depth: number) => {
    for (const entry of listed[folder] ?? []) {
      const open = entry.dir && opened[entry.path] === true;
      rows.push({ entry, depth, open, waiting: open && !listed[entry.path] });
      if (open) walk(entry.path, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}

export const sameEntries = (a: readonly FolderEntry[] | undefined, b: readonly FolderEntry[]): boolean =>
  a !== undefined && a.length === b.length && a.every(({ path, dir, ignored }, at) => path === b[at]!.path && dir === b[at]!.dir && ignored === b[at]!.ignored);

/** What a key does in a tree, as every tree does it. */
export type TreeMove = { go: number } | { turn: number; open: boolean } | null;

export function treeMove(key: string, rows: readonly TreeRow[], at: number, page: number): TreeMove {
  const last = rows.length - 1;
  const row = rows[at];
  if (last < 0) return null;
  if (key === "Home") return { go: 0 };
  if (key === "End") return { go: last };
  if (key === "ArrowDown") return { go: Math.min(last, at + 1) };
  if (key === "ArrowUp") return { go: at < 0 ? last : Math.max(0, at - 1) };
  if (key === "PageDown") return { go: Math.min(last, Math.max(0, at) + page) };
  if (key === "PageUp") return { go: Math.max(0, at - page) };
  if (!row) return null;
  if (key === "ArrowRight" && row.entry.dir) {
    if (!row.open) return { turn: at, open: true };
    return rows[at + 1]?.depth === row.depth + 1 ? { go: at + 1 } : null;
  }
  if (key === "ArrowLeft") {
    if (row.open) return { turn: at, open: false };
    const parent = rows.findLastIndex((other, index) => index < at && other.depth < row.depth);
    return parent >= 0 ? { go: parent } : null;
  }
  return null;
}

/** The next row whose name starts with what was typed, round from `at`. The same letter again goes to the next one with it. */
export function typedRow(typed: string, rows: readonly TreeRow[], at: number): number {
  const same = [...typed].every((letter) => letter === typed[0]);
  const start = (same ? typed[0]! : typed).toLowerCase();
  const from = same ? at + 1 : Math.max(0, at);
  for (let step = 0; step < rows.length; step += 1) {
    const index = (from + step) % rows.length;
    if (rows[index]!.entry.name.toLowerCase().startsWith(start)) return index;
  }
  return -1;
}
