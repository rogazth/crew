import { fuzzyMatch } from "./fuzzy";
import { plainLetters } from "./plainText";
import type { LineMatch, ProjectFile } from "./protocol";
import type { Run } from "./runs";

/** The letters a list of files is looked through by, once each list. */
const letters = new WeakMap<readonly ProjectFile[], string[]>();
const lettersOf = (files: readonly ProjectFile[]) => letters.get(files) ?? letters.set(files, files.map(({ relative }) => plainLetters(relative))).get(files)!;

/** Whether each letter is there, in order: most of a long list goes by this, before any is scored. */
function has(text: string, wanted: string): boolean {
  let at = -1;
  for (const letter of wanted) if ((at = text.indexOf(letter, at + 1)) < 0) return false;
  return true;
}

/** The most that are scored. Past it what was typed says too little, and names that start with it come first. */
const SCORED = 3000;

export type Named = { file: ProjectFile; /** The letters of its name that answered: none when its folders did. */ marks: readonly number[] };

/** Whether what answered is words, or the start of them: letters scattered through a long path are in any of them. */
const isFirm = (text: string, positions: readonly number[]) => positions.every((at, i) => at === positions[i - 1]! + 1 || at === 0 || /[^\p{L}\p{N}]/u.test(text[at - 1]!) || /[^\p{Lu}]\p{Lu}/u.test(text.slice(at - 1, at + 1)));

/** The files a query names, the best first. One found in its name goes before one found in its folders. `firm`: only by whole words or how they start. */
export function namedFiles(query: string, files: readonly ProjectFile[], most: number, firm = true): Named[] {
  const wanted = plainLetters(query).replace(/\s+/g, "");
  if (!wanted) return [];
  const known = lettersOf(files);
  let some = files.filter((_, at) => has(known[at]!, wanted));
  if (some.length > SCORED) some = [...some.filter(({ name }) => plainLetters(name).includes(wanted)), ...some].slice(0, SCORED);
  const hitIn = (text: string) => {
    const hit = fuzzyMatch(query, text);
    return hit && (!firm || isFirm(text, hit.positions)) ? hit : null;
  };
  return [...new Set(some)]
    .flatMap((file) => {
      const name = query.includes("/") ? null : hitIn(file.name);
      const hit = name ?? hitIn(file.relative);
      return hit ? [{ file, marks: name?.positions ?? [], score: hit.score + (name ? 40 : 0) }] : [];
    })
    .sort((a, b) => b.score - a.score || a.file.relative.length - b.file.relative.length)
    .slice(0, most)
    .map(({ file, marks }) => ({ file, marks }));
}

/** The same, for a field that is only for files: the letters may be anywhere in one, as long as they are in order. */
export const findFiles = (query: string, files: readonly ProjectFile[], most: number): ProjectFile[] => namedFiles(query, files, most, false).map(({ file }) => file);

/** A line that was found, cut where what was looked for starts and ends. Its marks are counted in the whole line, and `preview` is a part of it. */
export function lineRuns({ preview, previewStart, ranges }: LineMatch): Run[] {
  const runs: Run[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    const start = Math.max(at, Math.min(preview.length, from - previewStart));
    const end = Math.max(start, Math.min(preview.length, to - previewStart));
    if (end === start) continue;
    if (start > at) runs.push({ text: preview.slice(at, start), hit: false });
    runs.push({ text: preview.slice(start, end), hit: true });
    at = end;
  }
  if (at < preview.length) runs.push({ text: preview.slice(at), hit: false });
  return runs;
}
