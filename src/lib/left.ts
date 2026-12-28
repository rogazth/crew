/** How far down each page was left, by what it is of: the place, and then what is open in it (kit/useLeft.ts keeps it, for any Page with an `of`). */
const downs = new Map<string, number>();

export const leftKey = (...of: string[]): string => of.join("\n");

export const downOf = (key: string): number => downs.get(key) ?? 0;
export const keepDown = (key: string, down: number) => void downs.set(key, down);

/** It starts from its top the next time, and so does all that is inside of it. */
export function forgetDown(...of: string[]) {
  const key = leftKey(...of);
  for (const held of [downs, pages]) for (const one of held.keys()) if (one === key || one.startsWith(`${key}\n`)) held.delete(one);
}

/** How something of a page is known in the page that is drawn after it: what it is, what it is called, and which of those it is, in its message when it is in one. */
export type Spot = { row: string | null; tag: string; role: string | null; label: string | null; words: string | null; nth: number };
/** A field with some `words` in it: where the caret was, or what was chosen, and what of it was in sight. */
export type FieldLeft = { spot: Spot; words: string; from: number; to: number; way: "forward" | "backward" | "none"; down: number; over: number; /** How the composer's says what was in sight. */ inSight: unknown };
/** What a tab's page was left with, besides how far down it was: its fields, what had the keys, and the boxes that were scrolled in its messages. */
export type PageLeft = { fields: FieldLeft[]; keys: Spot | null; boxes: { spot: Spot; down: number; over: number }[] };

/** By tab (shell/AsLeft.tsx). */
const pages = new Map<string, PageLeft>();
export const pageLeft = (key: string): PageLeft | undefined => pages.get(key);
export const keepPage = (key: string, page: PageLeft) => void pages.set(key, page);
