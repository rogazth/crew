// Simple formatting while typing in the composer: lists that carry on, nest and keep their numbers.
// Not a markdown editor: the text stays plain markdown, and every change is one edit of the draft's text.

/** One replacement of the text: `[start, end)` becomes `insert`, then the selection is `[selStart, selEnd]`. */
export interface TextEdit {
  start: number;
  end: number;
  insert: string;
  selStart: number;
  selEnd: number;
}

export interface ListItem {
  /** Where the line starts in the text. */
  lineStart: number;
  /** Where the line ends (before its `\n`, or the text's end). */
  lineEnd: number;
  /** Leading spaces or tabs. */
  indent: string;
  /** `-`, `*`, `+`, or a number with its `.` or `)`. */
  marker: string;
  /** The spaces after the marker, and a task box `[ ] ` if there is one. */
  gap: string;
  /** Where the item's own text begins in the text. */
  contentStart: number;
}

const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])( +(?:\[[ xX]\] )?)/;
const FENCE = /^[ \t]*(?:```|~~~)/;

/** A list item as the lists around it place it. */
export interface ListLine extends ListItem {
  /** How many lists it is nested in: 0 for an item of an outermost list. */
  depth: number;
  /** The number the text gives a numbered item; null on a bullet. */
  number: number | null;
  /** The number its place in its list gives it; null on a bullet. */
  ordinal: number | null;
  /** What a numbered item's marker reads as at its depth: `1.`, then `a.`, then `i.`. Empty on a bullet. */
  label: string;
  /** The widest label of its list, in characters without the `.` or `)`; 0 for bullets. */
  chars: number;
  /** The same for each list it is nested in, outermost first. */
  outer: number[];
}

/** One replacement of `[from, to)`, as the editor takes changes. */
export interface Change {
  from: number;
  to: number;
  insert: string;
}

interface Parsed extends ListItem {
  /** The indent in columns. */
  width: number;
  number: number | null;
  /** A numbered item's `.` or `)`. */
  delim: string;
}

function lineBounds(text: string, at: number): { lineStart: number; lineEnd: number } {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const newline = text.indexOf("\n", at);
  return { lineStart, lineEnd: newline === -1 ? text.length : newline };
}

/** Leading whitespace in columns: a tab runs to the next stop of four, as markdown counts it. */
function widthOf(indent: string): number {
  let width = 0;
  for (const ch of indent) width = ch === "\t" ? width + 4 - (width % 4) : width + 1;
  return width;
}

function parse(line: string, lineStart: number): Parsed | null {
  const match = ITEM.exec(line);
  if (!match) return null;
  const [whole, indent, marker, gap] = match as unknown as [string, string, string, string];
  const numbered = /^(\d+)([.)])$/.exec(marker);
  return {
    lineStart,
    lineEnd: lineStart + line.length,
    indent,
    marker,
    gap,
    contentStart: lineStart + whole.length,
    width: widthOf(indent),
    number: numbered ? Number(numbered[1]) : null,
    delim: numbered?.[2] ?? "",
  };
}

/** The list item on the line that holds `at`, or null if that line is no list item. */
export function listItemAt(text: string, at: number): ListItem | null {
  const { lineStart, lineEnd } = lineBounds(text, at);
  return parse(text.slice(lineStart, lineEnd), lineStart);
}

/**
 * The text's list items, in runs of lines that follow one another. An empty line, a plain line or a
 * code fence ends a run, and what a fence holds is code, never a list.
 */
function listRuns(text: string): Parsed[][] {
  const runs: Parsed[][] = [];
  let run: Parsed[] | null = null;
  let fenced = false;
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const fence = FENCE.test(line);
    if (fence) fenced = !fenced;
    const item = fence || fenced ? null : parse(line, lineStart);
    if (!item) run = null;
    else if (run) run.push(item);
    else runs.push((run = [item]));
    lineStart += line.length + 1;
  }
  return runs;
}

function alpha(n: number): string {
  let out = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(97 + ((n - 1) % 26)) + out;
  return out;
}

const ROMAN: [number, string][] = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

function roman(n: number): string {
  let out = "";
  for (const [value, digits] of ROMAN) for (; n >= value; n -= value) out += digits;
  return out;
}

/** A number as a list writes it at each depth of numbering: 1, then a, then i, and round again. */
function numeral(n: number, style: number): string {
  if (n < 1 || style === 0) return String(n);
  if (style === 1) return alpha(n);
  return n < 4000 ? roman(n) : String(n);
}

interface Level {
  width: number;
  /** What tells one list from the next at the same indent: the bullet, or a number's `.` or `)`. */
  kind: string;
  next: number;
  style: number;
  chars: number;
}

/**
 * Places a run's items in their lists. A deeper indent opens a list inside the item above; a new bullet
 * or separator at the same indent starts a new list, as markdown reads it. A list inside another counts
 * from 1, and an outermost one from its first item's own number (or from `start`, for the run's first).
 */
function placeRun(run: Parsed[], start: number | null = null): ListLine[] {
  const stack: Level[] = [];
  const placed = run.map((item, index) => {
    while (stack.length > 0 && stack[stack.length - 1]!.width > item.width) stack.pop();
    const kind = item.number === null ? item.marker : item.delim;
    let level = stack[stack.length - 1];
    if (!level || level.width < item.width || level.kind !== kind) {
      if (level && level.width === item.width) stack.pop();
      const first = stack.length > 0 ? 1 : ((index === 0 ? start : null) ?? item.number ?? 1);
      const style = item.number === null ? 0 : stack.filter((outer) => /[.)]/.test(outer.kind)).length % 3;
      level = { width: item.width, kind, next: first, style, chars: 0 };
      stack.push(level);
    }
    const ordinal = item.number === null ? null : level.next++;
    const label = item.number === null ? "" : numeral(item.number, level.style) + item.delim;
    level.chars = Math.max(level.chars, label.length - 1);
    return { item, ordinal, label, levels: [...stack] };
  });
  return placed.map(({ item, ordinal, label, levels }) => ({
    lineStart: item.lineStart,
    lineEnd: item.lineEnd,
    indent: item.indent,
    marker: item.marker,
    gap: item.gap,
    contentStart: item.contentStart,
    depth: levels.length - 1,
    number: item.number,
    ordinal,
    label,
    chars: levels[levels.length - 1]!.chars,
    outer: levels.slice(0, -1).map((level) => level.chars),
  }));
}

/** A list's marker column: room for its widest number, and a bullet's or a single digit's 1.5em at least. */
const markWidth = (chars: number) => (chars > 0 ? `${chars}ch + 0.9em` : "1.5em");

/**
 * Where an item sits, as CSS lengths: `pad`, how far in the lists it is nested in move it (each by its
 * column and gap, so it starts under their text), and `mark`, its own marker column. The composer and the
 * sent bubble draw a list the same with them.
 */
export function listColumns(item: ListLine): { pad: string; mark: string } {
  const pad = item.outer.map((chars) => `${markWidth(chars)} + 0.25em`).join(" + ") || "0px";
  return { pad: `calc(${pad})`, mark: `calc(${markWidth(item.chars)})` };
}

/** One line of a message as the bubble draws it: plain text, or a list item with the text after its marker. */
export type DrawnLine = { kind: "text"; text: string } | { kind: "item"; item: ListLine; text: string; box: string };

/** The message's lines, its list items placed in their lists as the composer showed them. */
export function drawnLines(text: string): DrawnLine[] {
  const items = new Map(listLines(text).map((item) => [item.lineStart, item]));
  const lines: DrawnLine[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const item = items.get(lineStart);
    lines.push(
      item
        ? { kind: "item", item, text: text.slice(item.contentStart, item.lineEnd), box: /\[[ xX]\]/.exec(item.gap)?.[0] ?? "" }
        : { kind: "text", text: line },
    );
    lineStart += line.length + 1;
  }
  return lines;
}

const CODE = /`[^`\n]+`/g;

/** A line cut into its inline `code` (without the ticks) and the text around it. */
export function codeRuns(line: string): { code: boolean; text: string }[] {
  const runs: { code: boolean; text: string }[] = [];
  let at = 0;
  for (const match of line.matchAll(CODE)) {
    if (match.index > at) runs.push({ code: false, text: line.slice(at, match.index) });
    runs.push({ code: true, text: match[0].slice(1, -1) });
    at = match.index + match[0].length;
  }
  if (at < line.length) runs.push({ code: false, text: line.slice(at) });
  return runs;
}

/** Every list item of the text, placed in its list. */
export function listLines(text: string): ListLine[] {
  return listRuns(text).flatMap((run) => placeRun(run));
}

const holds = (run: Parsed[], at: number) => at >= run[0]!.lineStart && at <= run[run.length - 1]!.lineEnd;

/** The number the run of list items at `at` starts from, or null where there is none. */
export function listStart(text: string, at: number): number | null {
  return listRuns(text).find((run) => holds(run, at))?.[0]?.number ?? null;
}

/**
 * The changes that make each numbered item's number its place in its list, in the runs of list items
 * that hold one of the `at` positions. `start` is the number the first of them counted from before the
 * edit, so taking a list's first item away does not move where the list starts.
 */
export function renumber(text: string, at: readonly number[], start: number | null = null): Change[] {
  const changes: Change[] = [];
  for (const run of listRuns(text)) {
    if (!at.some((pos) => holds(run, pos))) continue;
    for (const line of placeRun(run, start)) {
      if (line.ordinal === null || line.ordinal === line.number) continue;
      const from = line.lineStart + line.indent.length;
      changes.push({ from, to: from + line.marker.length - 1, insert: String(line.ordinal) });
    }
  }
  return changes;
}

function nextMarker(marker: string): string {
  const numbered = /^(\d+)([.)])$/.exec(marker);
  if (!numbered) return marker;
  return `${Number(numbered[1]) + 1}${numbered[2]}`;
}

/**
 * What a new line does on a list item: carries the list on with the same marker and indent (a number
 * goes up by one, a task box starts unticked), or on an empty item steps out of the list: out a level
 * when it is indented, and otherwise the marker goes. Null when the caret is not in a list item's
 * text, so the new line is an ordinary one.
 */
export function continueList(text: string, selStart: number, selEnd: number = selStart): TextEdit | null {
  const item = listItemAt(text, selStart);
  if (!item) return null;
  // A selection that runs past the line, or a caret inside the marker itself, is left to the editor.
  if (selEnd > item.lineEnd || selStart < item.contentStart) return null;
  const content = text.slice(item.contentStart, item.lineEnd);
  if (content.trim() === "" && selStart === selEnd) {
    // An empty item steps out of its list: an indented one moves out a level, and one with no indent
    // ends the list, its marker gone and the line left empty.
    const out = item.indent ? indentList(text, selStart, selEnd, -1) : null;
    return out ?? { start: item.lineStart, end: item.lineEnd, insert: "", selStart: item.lineStart, selEnd: item.lineStart };
  }
  const gap = item.gap.replace(/\[[xX]\]/, "[ ]");
  const insert = `\n${item.indent}${nextMarker(item.marker)}${gap}`;
  const caret = selStart + insert.length;
  return { start: selStart, end: selEnd, insert, selStart: caret, selEnd: caret };
}

/**
 * Backspace with the caret right after a list marker takes the whole marker at once, as an editor
 * would: an empty item goes with the line break before it (the caret lands at the end of the line
 * above), and an item with text keeps its text as a plain line. Null anywhere else.
 */
export function removeListMarker(text: string, selStart: number, selEnd: number = selStart): TextEdit | null {
  if (selStart !== selEnd) return null;
  const item = listItemAt(text, selStart);
  if (!item || selStart !== item.contentStart) return null;
  const empty = text.slice(item.contentStart, item.lineEnd).trim() === "";
  if (empty && item.lineStart > 0) {
    const at = item.lineStart - 1;
    return { start: at, end: item.lineEnd, insert: "", selStart: at, selEnd: at };
  }
  return { start: item.lineStart, end: item.contentStart, insert: "", selStart: item.lineStart, selEnd: item.lineStart };
}

export const INDENT = "  ";

/** How much of a line's leading whitespace one outdent takes: one tab, or up to two spaces. */
function outdentWidth(indent: string): number {
  if (indent.startsWith("\t")) return 1;
  let width = 0;
  while (width < INDENT.length && indent[width] === " ") width++;
  return width;
}

/**
 * How a run's items from `from` on move in (1) or out (-1) a level, down to the line that starts at or
 * before `last` and whatever is nested in it. In, they go under the item above them at their level, at
 * the column its text starts at (3 under `1. `, 2 under `- `), which is where markdown nests; with no
 * such item there is nothing to go under. Out, they become items of the list around them and take its
 * marker; with no list around them they lose what indent they have. What is nested in a moved item
 * follows it, each line at the column its own item's text starts at.
 */
function moveItems(run: Parsed[], from: number, last: number, direction: 1 | -1): Change[] {
  const head = run[from]!;
  let target: number;
  let around: Parsed | undefined;
  if (direction === 1) {
    let above = from - 1;
    while (above >= 0 && run[above]!.width > head.width) above--;
    const sibling = run[above];
    if (!sibling || sibling.width < head.width) return [];
    // An item that already has a list inside it takes the newcomer into that list.
    target = above + 1 < from ? run[above + 1]!.width : sibling.width + sibling.marker.length + 1;
  } else {
    let above = from - 1;
    while (above >= 0 && run[above]!.width >= head.width) above--;
    around = run[above];
    target = around ? around.width : widthOf(head.indent.slice(outdentWidth(head.indent)));
    if (target === head.width) return [];
  }
  let to = from;
  while (to + 1 < run.length && (run[to + 1]!.lineStart <= last || run[to + 1]!.width > head.width)) to++;
  const changes: Change[] = [];
  // The moved items a line is nested in: the indent each had, and the column its text now starts at.
  const stack: { was: number; column: number }[] = [];
  let taken = 0;
  for (const item of run.slice(from, to + 1)) {
    let width = target;
    let marker = item.marker;
    if (item.width <= head.width) {
      stack.length = 0;
      if (around) marker = around.number === null ? around.marker : `${around.number + ++taken}${around.delim}`;
    } else {
      while (stack.length > 0 && stack[stack.length - 1]!.was >= item.width) stack.pop();
      width = stack[stack.length - 1]?.column ?? target;
    }
    stack.push({ was: item.width, column: width + marker.length + 1 });
    const indent = " ".repeat(width);
    const markerAt = item.lineStart + item.indent.length;
    if (indent !== item.indent) changes.push({ from: item.lineStart, to: markerAt, insert: indent });
    if (marker !== item.marker) changes.push({ from: markerAt, to: markerAt + item.marker.length, insert: marker });
  }
  return changes;
}

/**
 * Tab or ⇧Tab on list items: every list line the selection touches moves in or out a level, with what
 * is nested in it, as one edit. Null when no line there is a list item or none of them can move (the
 * first item of a list has nothing to go under; an item with no indent has nowhere to go out to).
 */
export function indentList(text: string, selStart: number, selEnd: number, direction: 1 | -1): TextEdit | null {
  const first = lineBounds(text, selStart).lineStart;
  // A selection that ends at the very start of a line does not take that line in.
  const lastAt = selEnd > selStart && text[selEnd - 1] === "\n" ? selEnd - 1 : selEnd;
  const last = lineBounds(text, lastAt).lineStart;
  const changes: Change[] = [];
  for (const run of listRuns(text)) {
    // Out, the move starts at the first line that has somewhere to go: the unindented ones before it stay.
    const from = run.findIndex((item) => item.lineStart >= first && item.lineStart <= last && (direction === 1 || item.width > 0));
    if (from !== -1) changes.push(...moveItems(run, from, last, direction));
  }
  if (changes.length === 0) return null;
  const start = changes[0]!.from;
  const end = changes[changes.length - 1]!.to;
  let insert = "";
  let at = start;
  for (const change of changes) {
    insert += text.slice(at, change.from) + change.insert;
    at = change.to;
  }
  // A position moves with its line; one inside what a change replaced keeps its place in it, as far as the new text goes.
  const map = (pos: number) => {
    let moved = pos;
    for (const change of changes) {
      if (pos <= change.from) break;
      const length = change.to - change.from;
      moved += pos >= change.to ? change.insert.length - length : Math.min(pos - change.from, change.insert.length) - (pos - change.from);
    }
    return moved;
  };
  return { start, end, insert, selStart: map(selStart), selEnd: map(selEnd) };
}

/** True when the caret's line is a list item: Tab then indents instead of leaving the field. */
export function onListLine(text: string, at: number): boolean {
  return listItemAt(text, at) !== null;
}

/** True when the caret's line is an indented list item: ⇧Tab then outdents instead of cycling access. */
export function onIndentedListLine(text: string, at: number): boolean {
  const item = listItemAt(text, at);
  return item !== null && item.indent.length > 0;
}
