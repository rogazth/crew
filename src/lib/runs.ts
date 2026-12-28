import { plainText } from "./plainText";

/** A stretch of a text, and whether it is what was looked for. */
export type Run = { text: string; hit: boolean };

/** `text` cut where `marks` start and end. `from`: where it starts in what they are counted in. */
export function runsOf(text: string, marks: readonly number[], from = 0): Run[] {
  const runs: Run[] = [];
  const marked = new Set(marks);
  for (let at = 0; at < text.length; at++) {
    const hit = marked.has(at + from);
    const last = runs.at(-1);
    if (last?.hit === hit) last.text += text[at]!;
    else runs.push({ text: text[at]!, hit });
  }
  return runs;
}

/** What crewd puts around each match (MARK_OPEN and MARK_CLOSE in crew-core's messages.rs): characters no text can hold. */
const OPEN = "\u{e000}";
const CLOSE = "\u{e001}";
/** Letters kept before the first match, so it is seen in a short line. */
const BEFORE = 24;

/** A line crewd found, without its formatting, from a little before what was looked for. `before`: how many letters, where there is room for more. */
export function excerptOf(snippet: string, before = BEFORE): Run[] {
  const line = plainText(snippet)
    // A snippet starts and ends anywhere, so half of a pair may be in it.
    .replace(/\*\*|`+|\]\([^)\s]*\)?/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const first = Math.max(0, line.indexOf(OPEN));
  const space = first > before ? line.indexOf(" ", first - before) : -1;
  // One long word up to the match: there is nothing of it worth keeping.
  const from = first <= before ? 0 : space >= 0 && space < first ? space + 1 : first;
  const runs: Run[] = from > 0 ? [{ text: "…", hit: false }] : [];
  for (const piece of line.slice(from).split(OPEN)) {
    const [hit, rest] = piece.includes(CLOSE) ? piece.split(CLOSE) : ["", piece];
    if (hit) runs.push({ text: hit, hit: true });
    if (rest) runs.push({ text: rest, hit: false });
  }
  return runs;
}
