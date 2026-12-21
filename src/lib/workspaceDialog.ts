// What the workspace dialog decides on its own, before or without crewd: which accounts a workspace gets, what a
// switch does to an account's list, how a connector's accounts read in one line, and whether a workspace being
// made holds anything that closing would lose.
import { tidyRule } from "./rules";

/** The dialog's sections, in the order its sidebar lists them. */
export type SectionKey = "general" | "connectors" | "rules";

/** An account as the dialog reads it: its id and the workspaces it is for, `null` for every one. */
export type Reach = { id: string; workspaces: string[] | null };

/** Whether an account reaches workspace `id`. */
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

/**
 * A workspace being made: what each account would be in it, the global ones
 * on (what it gets anyway), unless the person switched it here (`chosen`).
 */
export const draftOn = (account: Reach, chosen: Record<string, boolean>): boolean => chosen[account.id] ?? account.workspaces === null;

/**
 * The lists to write once the workspace exists as `id`, for the accounts the
 * person switched away from what the workspace would have had anyway. `all`:
 * every workspace, this one too.
 */
export function bindingsFor(accounts: Reach[], chosen: Record<string, boolean>, id: string, all: string[]): Reach[] {
  return accounts.flatMap((account) => {
    const on = chosen[account.id];
    if (on === undefined || on === (account.workspaces === null)) return [];
    return [{ id: account.id, workspaces: switched(account.workspaces, id, on, all) }];
  });
}

/** The rules of `wanted` not stored yet (`stored`, the bodies there are): what a try again adds, so none is kept twice. */
export const rulesToAdd = (wanted: string[], stored: string[]): string[] => {
  const there = new Set(stored.map((body) => body.trim()));
  return wanted.filter((body) => !there.has(body.trim()));
};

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

/** What a workspace being made holds; any of it is lost on a close. */
export type Drafted = {
  name: string;
  image: boolean;
  repos: number;
  description: string;
  rules: number;
  /** Accounts switched away from what it would get anyway. */
  switched: number;
};

/** Whether closing would throw anything away: then it asks first. */
export const holdsDraft = (d: Drafted): boolean =>
  Boolean(d.name.trim() || d.image || d.repos || d.description.trim() || d.rules || d.switched);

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
