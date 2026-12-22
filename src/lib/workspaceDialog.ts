// What the workspace dialog decides on its own, before or without crewd: which accounts a workspace gets, what a
// switch does to an account's list, and which rules being written a close would lose.
import { tidyRule } from "./rules";

/** The dialog's sections, in the order its sidebar lists them. */
export type SectionKey = "general" | "connectors" | "rules";

/** Whether an account reaches workspace `id`: `null` is every one. */
export const onIn = (workspaces: string[] | null, id: string): boolean => workspaces === null || workspaces.includes(id);

/**
 * The account's list once switched on or off for `id`. Off from "every one" is
 * every other one by name (`all`), so it no longer turns on by itself in new
 * workspaces; on keeps "every one" as it is, and a list that comes to name every
 * workspace there is goes back to "every one", new ones too.
 */
export function switched(workspaces: string[] | null, id: string, on: boolean, all: string[]): string[] | null {
  if (!on) return (workspaces ?? all).filter((other) => other !== id);
  if (workspaces === null) return null;
  const next = [...new Set([...workspaces, id])];
  return all.every((one) => next.includes(one)) ? null : next;
}

/** Rules being written and not saved yet: a stored row's edit by its key, and the new ones, each with its own Save. */
export type RuleDrafts = { edits: Record<number, string>; fresh: { key: number; text: string }[] };

export const NO_RULE_DRAFTS: RuleDrafts = { edits: {}, fresh: [] };

/** How many of them hold something a close would lose: an edit that changes its rule, a new one with words in it. */
export function pendingRules(drafts: RuleDrafts, rows: { key: number; text: string }[] | null): number {
  const edited = (rows ?? []).filter((row) => {
    const text = drafts.edits[row.key];
    return text !== undefined && tidyRule(text) !== tidyRule(row.text);
  }).length;
  return edited + drafts.fresh.filter((one) => tidyRule(one.text)).length;
}

/** Folded for comparing: lower case, accents off. */
const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** "Add connector"'s search: each word typed is found whole somewhere in `text`, not as letters strewn in order. */
export function matchesWords(query: string, text: string): boolean {
  const hay = folded(text);
  return folded(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}
