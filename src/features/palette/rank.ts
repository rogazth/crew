import { fuzzyMatch } from "../../lib/fuzzy";
import { plainLetters } from "../../lib/plainText";
import type { Item } from "./item";

/** `marks`: the letters that answered, counted in the name and, after a space, its fact. */
export type Found = Item & { marks: readonly number[] };

/** Between two that answer as well, the one in the workspace on screen: what two letters in a row are worth. */
const HERE = 8;
/** Found by its other words, it comes after those found by name. */
const ALSO = 24;
/** Each letter that is not asked for takes a little: among those that answer as well, the shortest. */
const SPARE = 0.1;
/** The word as it is, over the first letters of several. */
const WHOLE = 16;

const LETTER = /[\p{L}\p{N}]/u;
const startsWord = (text: string, at: number) => at === 0 || !LETTER.test(text[at - 1]!);

const plains = new Map<string, string>();
/** Without capitals or accents, worked out once: it is looked in for each letter typed, over hundreds of names. */
function plain(text: string): string {
  let known = plains.get(text);
  if (known === undefined) {
    known = plainLetters(text);
    plains.set(text, known);
  }
  return known;
}

/** `firm`: it has the words, or its own start with their letters. */
type Match = { positions: readonly number[]; score: number; firm: boolean };

/** Those that answer the query, the best first. Letters that are only scattered through a name count when nothing better answers. */
export function rank(query: string, items: readonly Item[], most: number): Found[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const hits = items.flatMap((item) => {
    const match = answerOf(query, words, item);
    return match ? [{ item, match, score: match.score + (item.here ? HERE : 0) }] : [];
  });
  const firm = hits.filter(({ match }) => match.firm);
  return (firm.length > 0 ? firm : hits)
    .toSorted((a, b) => b.score - a.score || (b.item.at ?? 0) - (a.item.at ?? 0))
    .slice(0, most)
    .map(({ item, match }) => ({ ...item, marks: match.positions }));
}

function answerOf(query: string, words: readonly string[], { name, fact, also }: Item): Match | null {
  const named = matchIn(query, words, name);
  if (named?.firm) return named;
  // "manager harbor": the one of that name in that workspace.
  const placed = fact && words.length > 1 ? matchIn(query, words, `${name} ${fact}`) : null;
  if (placed?.firm && placed.positions.some((at) => at < name.length)) return { ...placed, score: placed.score - ALSO };
  const other = also ? wholeIn(words, plain(also)) : null;
  if (other?.starts) return { ...other, positions: [], score: other.score - ALSO };
  return named;
}

function matchIn(query: string, words: readonly string[], text: string): Match | null {
  const bare = plain(text);
  if (!words.every((word) => hasInOrder(word, bare))) return null;
  // The same letter is at the same place in both, but for a few that are written with two.
  const whole = bare.length === text.length ? wholeIn(words, bare) : null;
  if (whole) return whole;
  const match = fuzzyMatch(query, text);
  if (!match) return null;
  // The matcher takes a whole point for each spare letter, and so puts a short name with the letters over a long one with the word.
  const score = match.score + spareIn(words, text) * (1 - SPARE);
  return { positions: match.positions, score, firm: match.positions.every((at, i) => at === match.positions[i - 1]! + 1 || startsWord(text, at)) };
}

/** Every word as it was typed, at the start of one of the text's if it can be. */
function wholeIn(words: readonly string[], text: string): (Match & { starts: boolean }) | null {
  const positions: number[] = [];
  let score = WHOLE - spareIn(words, text) * SPARE;
  let starts = true;
  for (const word of words) {
    const at = placeOf(word, text);
    if (at < 0) return null;
    const first = startsWord(text, at);
    starts &&= first;
    // As the matcher counts: a point a letter, more for one after another and for the start of a word. And a little for the very first.
    score += word.length + 8 * (word.length - 1) + (first ? 16 : 0) + (at === 0 ? 4 : 0);
    for (let letter = 0; letter < word.length; letter++) positions.push(at + letter);
  }
  return { positions, score, firm: true, starts };
}

function placeOf(word: string, text: string): number {
  const first = text.indexOf(word);
  for (let at = first; at >= 0; at = text.indexOf(word, at + 1)) if (startsWord(text, at)) return at;
  return first;
}

const spareIn = (words: readonly string[], text: string) => words.reduce((sum, word) => sum + text.length - word.length, 0);

/** Whether the matcher may find it at all, which most of the time it does not. */
function hasInOrder(word: string, text: string): boolean {
  let at = -1;
  for (const letter of word) if ((at = text.indexOf(letter, at + 1)) < 0) return false;
  return true;
}
