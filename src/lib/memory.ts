import type { Rule } from "./protocol";

/** What a bot remembers, the last first: what the person told it, and what it noted by itself, awake or as it tidies up at night. */
export type Memories = { told: Rule[]; learned: Rule[] };

export const isLearned = ({ origin }: Pick<Rule, "origin">): boolean => origin === "learned" || origin === "dreaming";

/** Without capitals or accents. */
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Whether a text has every word that is looked for, or the beginning of it, in any order. */
export function hasWords(text: string, query: string): boolean {
  const said = plain(text);
  return plain(query)
    .split(/\s+/)
    .every((word) => said.includes(word));
}

/** An older crewd names them in the order they were made, and may not say when. */
const lastFirst = (rules: readonly Rule[]) => rules.toReversed().toSorted((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

export function memoriesOf(rules: readonly Rule[], query = ""): Memories {
  const found = lastFirst(rules).filter(({ body }) => hasWords(body, query));
  return { told: found.filter((rule) => !isLearned(rule)), learned: found.filter(isLearned) };
}

/** As its machine keeps it: one line. */
export const tidy = (text: string): string => text.trim().replace(/\s+/g, " ");
