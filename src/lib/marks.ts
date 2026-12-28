/* What a person marks inside a line as they write: the field draws it (features/chat/composer/rich) and so does their message once it is sent
   (features/chat/MyWords.tsx), so both take it from here. People paste logs, patterns and code, so what may be something else stays as it is. */

/** `keeps`: its marks are drawn also once it is sent, since they may be letters. */
export type Marked = {
  kind: "strong" | "em" | "code" | "link" | "address";
  from: number;
  to: number;
  /** Its words, without its marks. */
  start: number;
  end: number;
  /** Where a link goes. */
  url?: string;
  keeps?: true;
};

/** A longer line is data, not something that was written. */
const LONGEST = 5000;

const CODE = /`([^`\n]+)`/g;
/** Words with no bracket in them, and an address with no space or bracket. */
const LINK = /\[([^[\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s()<>]+)\)/gi;
const ADDRESS = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** What ends the sentence, not the address. */
const TRAILING = /[.,;:!?'"*_~]+$/;
/** A mark opens after room or an opening sign, and closes before room or a closing one: in `a*b*c`, `src/**` and `__init__` there is none. */
const BEFORE = String.raw`(?<![^\s([{"'“‘¿¡—*_])`;
const AFTER = String.raw`(?![^\s)\]}"'”’.,;:!?…—*_])`;
/** The first and the last of the words inside: a pattern as `**\/*.ts` starts with a slash or a dot. */
const FIRST = String.raw`(?=[\p{L}\p{N}"'“‘¿¡([\x60@#$€£+-])`;
const LAST = String.raw`(?<=[\p{L}\p{N}\p{M}"'”’.,;:!?…)\]\x60%+])`;
const STRONG = new RegExp(String.raw`${BEFORE}\*\*${FIRST}((?:[^*\n]|\*(?!\*))+?)${LAST}\*\*${AFTER}`, "gu");
const EM_STAR = new RegExp(String.raw`${BEFORE}(?<!\*)\*${FIRST}([^*\n]+?)${LAST}\*(?!\*)${AFTER}`, "gu");
const EM_LINE = new RegExp(String.raw`${BEFORE}(?<!_)_${FIRST}([^_\n]+?)${LAST}_(?!_)${AFTER}`, "gu");

/** An address without the marks that end the sentence, and a `)` that it did not open. */
export function wholeAddress(raw: string): string {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING, "");
    for (const [open, close] of ["()", "[]", "{}"]) while (url.endsWith(close!) && url.split(close!).length > url.split(open!).length) url = url.slice(0, -1);
    if (url === before) return url;
  }
}

/** Whether some words are one address and nothing else. */
export function isAddress(words: string): boolean {
  const [found] = words.matchAll(ADDRESS);
  return found?.index === 0 && found[0] === words && wholeAddress(words) === words && /^https?:\/\/[^/?#]+/i.test(words) && URL.canParse(words);
}

/** What is marked in a line, by where it starts. One may be inside another, and never half in it. */
export function marksIn(line: string): Marked[] {
  if (line.length > LONGEST || !/[`*_:]/.test(line)) return [];
  const found: Marked[] = [];
  /** Alone: nothing inside is read. */
  const taken: { from: number; to: number }[] = [];
  const free = (from: number, to: number) => !taken.some((one) => one.from < to && from < one.to);

  for (const { index, 0: whole } of line.matchAll(CODE)) {
    const to = index + whole.length;
    found.push({ kind: "code", from: index, to, start: index + 1, end: to - 1 });
    taken.push({ from: index, to });
  }
  for (const { index, 0: whole, 1: words, 2: url } of line.matchAll(LINK)) {
    const to = index + whole.length;
    if (!free(index, to) || line[index - 1] === "!") continue;
    found.push({ kind: "link", from: index, to, start: index + 1, end: index + 1 + words!.length, url: url! });
    taken.push({ from: index, to });
  }
  for (const { index, 0: raw } of line.matchAll(ADDRESS)) {
    const url = wholeAddress(raw);
    const to = index + url.length;
    if (!free(index, to) || !/^https?:\/\/[^/?#]+/i.test(url)) continue;
    found.push({ kind: "address", from: index, to, start: index, end: to, url });
    taken.push({ from: index, to });
  }
  /** A mark that is in what is taken is not one: around it, whole, it is. */
  const around = (from: number, to: number, size: number) => taken.every((one) => one.to <= from || one.from >= to || (one.from >= from + size && one.to <= to - size));
  const strong: Marked[] = [];
  for (const { index, 0: whole } of line.matchAll(STRONG)) {
    const to = index + whole.length;
    if (around(index, to, 2)) strong.push({ kind: "strong", from: index, to, start: index + 2, end: to - 2 });
  }
  const em: Marked[] = [];
  for (const [mark, pattern] of [["*", EM_STAR], ["_", EM_LINE]] as const)
    for (const { index, 0: whole, 1: words } of line.matchAll(pattern)) {
      const to = index + whole.length;
      const nested = [...strong, ...em].every((one) => one.to <= index || one.from >= to || (one.start <= index && one.end >= to) || (index + 1 <= one.from && to - 1 >= one.to));
      if (!nested || !around(index, to, 1)) continue;
      // A lone word between stars may be a pattern: `rm *tmp*`.
      em.push({ kind: "em", from: index, to, start: index + 1, end: to - 1, ...(mark === "*" && !/\s/.test(words!) && { keeps: true }) });
    }
  return [...found, ...strong, ...em].sort((a, b) => a.from - b.from || b.to - a.to);
}

/** How long an address may read, and what is left of its end when it is cut. */
const READS = 52;
const TAIL = 16;
/** Where an address is cut to be read: what is between is there, and not drawn. */
export function cutOf({ length }: string): { from: number; to: number } | null {
  return length > READS + 4 ? { from: READS - TAIL, to: length - TAIL } : null;
}
