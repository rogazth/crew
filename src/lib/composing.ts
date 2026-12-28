import { crewLink, splitCrewLinks } from "./crewRefs";
import { fuzzyMatch } from "./fuzzy";
import { plainLetters } from "./plainText";
import type { CommandEntry } from "./protocol";

/** What is being typed at the caret that a menu can finish: someone or a file after `@`, a command or a skill after `/`. */
export type Asked = { sign: "@" | "/"; start: number; end: number; query: string };

type Named = { name: string };

/** The longest a name being typed may run before its `@` is taken for plain text. */
const NAME_MOST = 60;

export function askedAt(text: string, caret: number, names: readonly Named[]): Asked | null {
  const before = text.slice(0, caret);
  const word = /(?:^|\s)\/([^\s/]*)$/.exec(before);
  if (word) {
    const end = caret + /^[\w:.-]*/.exec(text.slice(caret))![0].length;
    return { sign: "/", start: caret - word[1]!.length - 1, end, query: word[1]! };
  }
  const start = before.lastIndexOf("@");
  if (start < 0 || (start > 0 && !/\s/.test(text[start - 1]!))) return null;
  const query = before.slice(start + 1);
  if (query.length > NAME_MOST || /^\s|\n/.test(query)) return null;
  // One that holds a whole name, and only spaces after it, is done.
  const whole = namesIn(before.slice(start), names)[0];
  if (whole?.from === 0 && /^\s+$/.test(before.slice(start + whole.to))) return null;
  return { sign: "@", start, end: caret + /^\S*/.exec(text.slice(caret))![0].length, query };
}

/** After a name there is nothing that would make it another word. */
const ENDS = /^(?![\p{L}\p{N}_\-/]|\.[\p{L}\p{N}_])/u;

/** Where each `@name` sits in a text. The longest name wins, and it ends where a word does. */
export function namesIn<T extends Named>(text: string, names: readonly T[]): { from: number; to: number; named: T }[] {
  const longest = names.filter(({ name }) => name).toSorted((a, b) => b.name.length - a.name.length);
  const found: { from: number; to: number; named: T }[] = [];
  for (const { index } of text.matchAll(/(?<!\S)@/g)) {
    if (index < (found.at(-1)?.to ?? 0)) continue;
    const named = longest.find(({ name }) => text.startsWith(name, index + 1) && ENDS.test(text.slice(index + 1 + name.length)));
    if (named) found.push({ from: index, to: index + 1 + named.name.length, named });
  }
  return found;
}

/** Someone picked by name while writing, and where that `@name` starts. Two can have one name, so who it is goes with the words. */
export type Mention = { id: string; name: string; at: number };

const endOf = ({ at, name }: Mention) => at + 1 + name.length;
const alike = (a: string, b: string, most: number, from: (text: string, at: number) => string) => {
  let same = 0;
  while (same < most && from(a, same) === from(b, same)) same += 1;
  return same;
};

/** Where the mentions are once the text changed. `caret`: where the hand that changed it is, for it may be one of two alike that went. */
export function follow(mentions: readonly Mention[], before: string, after: string, caret: number | null = null): readonly Mention[] {
  if (mentions.length === 0 || before === after) return mentions;
  const most = Math.min(before.length, after.length);
  const typedTo = caret !== null && after.length - caret <= most && before.endsWith(after.slice(caret)) ? after.length - caret : null;
  const end = typedTo ?? alike(before, after, most, (text, at) => text[text.length - 1 - at]!);
  const start = alike(before, after, most - end, (text, at) => text[at]!);
  return mentions.flatMap((mention) => {
    if (endOf(mention) <= start) return mention;
    return mention.at >= before.length - end ? { ...mention, at: mention.at + after.length - before.length } : [];
  });
}

/**
 * Who is named in a text, and where. One that was picked is who was picked, also when it has another name by now, while it is there to be named.
 * One only typed is when a single one has that name: which of two it is, nobody said.
 */
export function whoIn(text: string, names: readonly (Named & { id: string })[], picked: readonly Mention[] = []): { from: number; to: number; id: string; name: string; picked: boolean }[] {
  const known = new Set(names.map(({ id }) => id));
  const sure = picked.filter((mention) => text.startsWith(`@${mention.name}`, mention.at) && ENDS.test(text.slice(endOf(mention), endOf(mention) + 2))).map((mention) => ({ from: mention.at, to: endOf(mention), id: mention.id, name: mention.name, picked: true }));
  const typed = namesIn(text, names)
    .filter(({ from, to, named }) => !sure.some((one) => one.from < to && from < one.to) && names.filter(({ name }) => name === named.name).length === 1)
    .map(({ from, to, named }) => ({ from, to, id: named.id, name: named.name, picked: false }));
  return [...sure.filter(({ id }) => known.has(id)), ...typed].toSorted((a, b) => a.from - b.from);
}

/** The text as an agent reads it: each `@name` of someone is a link to who it is. */
export const withLinks = (text: string, names: readonly (Named & { id: string })[], picked: readonly Mention[] = []): string =>
  whoIn(text, names, picked).reduceRight((said, { from, to, name, id }) => said.slice(0, from) + crewLink(name, id) + said.slice(to), text);

/** What was sent, as it was written, with who each name in it is. */
export function unlinked(text: string): { text: string; named: Mention[] } {
  const named: Mention[] = [];
  let said = "";
  for (const piece of splitCrewLinks(text)) {
    if (piece.kind === "ref") named.push({ id: piece.id, name: piece.name, at: said.length });
    said += piece.kind === "ref" ? `@${piece.name}` : piece.text;
  }
  return { text: said, named };
}

/** The ones that answer what is typed: each word starts one of the name's, in order. The ones that start with it come first. */
export function named<T extends Named>(query: string, items: readonly T[], most: number): T[] {
  const words = plainLetters(query).split(/\s+/).filter(Boolean);
  const goesOn = /\s$/.test(query);
  const startOf = (name: string): number => {
    let at = 0;
    let first = -1;
    for (const word of words) {
      let found = name.indexOf(word, at);
      while (found > 0 && /[\p{L}\p{N}]/u.test(name[found - 1]!)) found = name.indexOf(word, found + 1);
      if (found < 0) return -1;
      if (first < 0) first = found;
      at = found + word.length;
    }
    return goesOn && !/\s/.test(name.slice(at)) ? -1 : Math.max(first, 0);
  };
  const hits = items.map((item) => ({ item, at: startOf(plainLetters(item.name)) })).filter(({ at }) => at >= 0);
  return [...hits.filter(({ at }) => at === 0), ...hits.filter(({ at }) => at > 0)].slice(0, most).map(({ item }) => item);
}

/** The best matches for a query among many: a project's files. */
export function closest<T>(query: string, items: readonly T[], said: (item: T) => string, most: number): T[] {
  const best: { item: T; score: number }[] = [];
  for (const item of items) {
    const hit = fuzzyMatch(query, said(item));
    if (!hit || (best.length === most && hit.score <= best.at(-1)!.score)) continue;
    const at = best.findIndex(({ score }) => score < hit.score);
    best.splice(at < 0 ? best.length : at, 0, { item, score: hit.score });
    if (best.length > most) best.pop();
  }
  return best.map(({ item }) => item);
}

/** What the composer has a control for, in sight: a provider's own command for it would only say it twice. Typed whole, it is sent as it is. */
const IN_SIGHT = new Set(["model", "effort", "fast", "access", "permissions", "approvals"]);

/** What `/` offers: starting the agent again, and a provider's command, only as the first word, where it works; a skill anywhere. What came with the CLI goes after the rest. */
export function commandsFor(entries: readonly CommandEntry[], query: string, first: boolean): CommandEntry[] {
  const called = ({ name, aliases = [] }: CommandEntry) => [name, ...aliases];
  const offers = ({ kind, name, place }: CommandEntry) => place !== "hidden" && (kind === "skill" || (first && (kind === "command" ? !IN_SIGHT.has(name) : name === "reload")));
  // Typed whole, one that is not offered is what was meant.
  if (first && entries.some((entry) => !offers(entry) && called(entry).includes(query))) return [];
  const score = (entry: CommandEntry) => Math.max(...called(entry).map((name) => fuzzyMatch(query, name)?.score ?? -Infinity));
  const hits = entries.filter(offers).map((entry) => ({ entry, score: score(entry), later: Number(entry.place === "more") })).filter((hit) => hit.score > -Infinity);
  return hits.toSorted((a, b) => a.later - b.later || b.score - a.score).map(({ entry }) => entry);
}

/** Where a text names what the provider can run: the command it opens with, and skills anywhere. */
export function runsIn(text: string, entries: readonly CommandEntry[]): { from: number; to: number; entry: CommandEntry }[] {
  if (!text.includes("/")) return [];
  const byName = new Map(entries.filter((entry) => entry.kind !== "crew").flatMap((entry) => [entry.name, ...(entry.aliases ?? [])].map((name) => [name, entry] as const)));
  return [...text.matchAll(/(?<!\S)\/([\w:.-]+)(?=$|[\s,;!?)])/g)].flatMap(({ index, 1: said }) => {
    // A sentence can end on the name.
    const name = byName.has(said!) ? said! : said!.replace(/\.+$/, "");
    const entry = byName.get(name);
    return entry && (entry.kind === "skill" || !text.slice(0, index).trim()) ? [{ from: index, to: index + 1 + name.length, entry }] : [];
  });
}

/** What a message asks of the provider besides its words: the command it opens with, and the skills it names. */
export function askedOf(text: string, entries: readonly CommandEntry[]): { command?: string; skills?: string[] } {
  const runs = runsIn(text, entries).map(({ entry }) => entry);
  const command = runs.find((entry) => entry.kind !== "skill")?.name;
  const skills = new Set(runs.filter((entry) => entry.kind === "skill").map(({ name }) => name));
  return { ...(command && { command }), ...(skills.size > 0 && { skills: [...skills] }) };
}

/** `@src/lib/tabs.ts` in a text: a file by its place in the folder the chat works in. A dot it ends on closes the sentence. */
const FILE = /(?<!\S)@([\w./~-]*[\w~-])/g;

/** The paths a text names with an at sign, and where: only what reads as one, since `@someone` is just words. */
export const filesIn = (text: string): { from: number; to: number; path: string }[] =>
  [...text.matchAll(FILE)].flatMap(({ index, 0: whole, 1: path }) => (/\w\.\w+$|^\.\w|\w\/\w/.test(path!) ? [{ from: index, to: index + whole.length, path: path! }] : []));

/** Whether a path can be named in a text and read back whole. */
export const canName = (path: string): boolean => filesIn(`@${path}`)[0]?.path === path;
