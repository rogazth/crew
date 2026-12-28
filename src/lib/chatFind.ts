/**
 * What the ⌘F of a chat looks for, read as crewd's index reads it (FTS5's unicode61, `fts_query` in messages.rs): words are runs of letters
 * and digits, and neither case nor accents count. What is typed between two spaces is words in a row, whatever is between them
 * ("src/lib/x.ts", "don't"); each of those can be anywhere in a message, and all must be. The very last word may only have begun.
 */

const TERM = /[\p{L}\p{N}]+/gu;
const MARKS = /\p{M}/gu;
const PLAIN = /^[\0-\x7f]*$/;

/** The most of what is typed that is looked for: a long paste would freeze the window. */
const MOST = 300;
export const lookedFor = (query: string): string => query.slice(0, MOST);

/** Scripts written with no spaces between words. crewd's index takes a run of their letters as one word. */
const UNSPACED = "[\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}]";
const STARTS_UNSPACED = new RegExp(`^${UNSPACED}`, "u");
const ENDS_UNSPACED = new RegExp(`${UNSPACED}$`, "u");
export const runsTogether = (query: string): boolean => new RegExp(UNSPACED, "u").test(lookedFor(query));

const foldChar = (char: string): string => char.normalize("NFD").replace(MARKS, "").toLowerCase();

/** The words that are looked for: each entry is one or more that go in a row. None when nothing typed is a word. */
export const phrasesOf = (query: string): string[][] =>
  lookedFor(query)
    .split(/\s+/)
    .map((typed) => foldChar(typed).match(TERM) ?? [])
    .filter((words) => words.length > 0)
    .map((words) => [...words]);

/** Finds them in a text: where each is, as [from, to) in it, in order and with none over another. */
export type Finder = (text: string) => [from: number, to: number][];

/** They hold only letters and digits, so nothing in them is read as part of the pattern. */
const looksOf = (phrases: readonly (readonly string[])[]) =>
  phrases.map((words, at) => {
    // Where no spaces part words, one can be anywhere in a run.
    const before = STARTS_UNSPACED.test(words[0]!) ? "" : "(?<![\\p{L}\\p{N}])";
    const after = at === phrases.length - 1 || ENDS_UNSPACED.test(words.at(-1)!) ? "" : "(?![\\p{L}\\p{N}])";
    return new RegExp(`${before}${words.join("[^\\p{L}\\p{N}]+")}${after}`, "gu");
  });

export function finderOf(phrases: readonly (readonly string[])[]): Finder {
  const looks = looksOf(phrases);
  return (text) => {
    const { folded, from, to } = fold(text);
    const found = looks.flatMap((look) => [...folded.matchAll(look)].map(({ 0: { length }, index }): [number, number] => [from(index), to(index + length - 1)]));
    found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const apart: [number, number][] = [];
    for (const [start, end] of found) {
      const last = apart.at(-1);
      if (last && start < last[1]) last[1] = Math.max(last[1], end);
      else apart.push([start, end]);
    }
    return apart;
  };
}

/** Whether a message has all of them, as the index would say. */
export function holderOf(phrases: readonly (readonly string[])[]): (text: string) => boolean {
  const looks = looksOf(phrases);
  return (text) => {
    const { folded } = fold(text);
    return looks.length > 0 && looks.every((look) => folded.search(look) >= 0);
  };
}

type Folded = { folded: string; from: (at: number) => number; to: (at: number) => number };

/** The text without case or accents, and where each letter of it was: one may come to be two, or none. */
function fold(text: string): Folded {
  if (PLAIN.test(text)) return { folded: text.toLowerCase(), from: (at) => at, to: (at) => at + 1 };
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of text) {
    const next = at + char.length;
    const letters = char < "\x80" ? char.toLowerCase() : foldChar(char);
    for (let unit = 0; unit < letters.length; unit += 1) {
      starts.push(at);
      ends.push(next);
    }
    folded += letters;
    at = next;
  }
  return { folded, from: (at) => starts[at]!, to: (at) => ends[at]! };
}

/** What a snippet of the index puts around each match. */
const MARKED = /\ue000([^\ue001]*)\ue001/g;
export const unmarked = (snippet: string): string => snippet.replace(/[\ue000\ue001]/g, "");

/**
 * Whether what the index found may be nowhere on screen: it reads the message as it was written, and Markdown does not draw a link's address,
 * a comment, the language of a block of code, the word that opens a callout, or the name of a note. Only the message itself can tell, and most need not be asked.
 */
export function mayHide(snippet: string): boolean {
  const marks = [...snippet.matchAll(MARKED)];
  return marks.every(({ index }) => {
    const before = unmarked(snippet.slice(0, index));
    const word = /\S*$/.exec(before)![0];
    return word.includes("](") || word.startsWith("```") || word.startsWith("[!") || word.includes("[^") || (word.startsWith("…") && word.length > 1) || before.lastIndexOf("<!--") > before.lastIndexOf("-->");
  });
}

/** The one a look starts at: the nearest over what is being read, or else the first under it. */
export const nearest = (hits: readonly number[], from: number): number | null => hits.findLast((pos) => pos <= from) ?? hits[0] ?? null;

/** The one after it, or before, in the order of the conversation, and around its ends. It may have gone from the list since. */
export function beside(hits: readonly number[], at: number | null, by: 1 | -1): number | null {
  if (at === null || hits.length === 0) return hits[0] ?? null;
  return by > 0 ? (hits.find((pos) => pos > at) ?? hits[0]!) : (hits.findLast((pos) => pos < at) ?? hits.at(-1)!);
}

/** The newest hits over the ones held: what is before them did not change. `whole`: there are no others. */
export function withNewest(held: readonly number[], newest: readonly number[], whole: boolean): number[] {
  const first = whole ? 0 : Math.min(...newest);
  return [...new Set([...held.filter((pos) => pos < first), ...newest])].sort((a, b) => a - b);
}
