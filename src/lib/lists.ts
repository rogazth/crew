/* The lists in what a person writes. The text stays plain Markdown: a list is drawn over it (features/chat/composer/rich, features/chat/MyWords.tsx), and
   each thing one does to it is one edit of the text. */

/** One replacement of the text: `[start, end)` becomes `insert`, then the selection is `[selStart, selEnd]`. */
export type TextEdit = { start: number; end: number; insert: string; selStart: number; selEnd: number };

type Marked = {
  /** Leading spaces or tabs. */
  indent: string;
  /** `-`, `*`, or a number with its `.` or `)`. */
  marker: string;
  /** The spaces after the marker, and a task's box `[ ] ` if there is one. */
  gap: string;
};

export type ListItem = Marked & {
  /** Where the line starts in the text, and where it ends, before its `\n`. */
  lineStart: number;
  lineEnd: number;
  /** Where the item's own words begin in the text. */
  contentStart: number;
};

/** One replacement of `[from, to)`, as the editor takes changes. */
export type Change = { from: number; to: number; insert: string };

type Parsed = ListItem & {
  /** The indent in columns. */
  width: number;
  number: number | null;
  /** A numbered item's `.` or `)`. */
  delim: string;
};

/** A plus opens no list: it is a line that came, in a diff that was pasted. */
const ITEM = /^([ \t]*)([-*]|\d{1,3}[.)])( +(?:\[[ xX]\] )?)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** From here on an indent is code, unless a list is around it. */
const CODE_INDENT = 4;

/** Leading whitespace in columns: a tab runs to the next stop of four, as Markdown counts it. */
function widthOf(indent: string): number {
  let width = 0;
  for (const letter of indent) width = letter === "\t" ? width + 4 - (width % 4) : width + 1;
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

/** What a line opens as, for a line whose words changed to be known as the same by the lists around it. */
export function openingOf(line: string): string {
  const item = ITEM.exec(line)?.[0];
  if (item) return item;
  return FENCE.test(line) ? line : line.trim() ? (/^(?:\+|@@|\s+(?:[\w-]+:(?:\s|$))?)/.exec(line)?.[0] ?? "word") : "";
}

/** The code between two fences, by lines. `last` is past the end of the text when nobody closed it: then the rest of it is code. */
export type Fence = { first: number; last: number; closed: boolean };

function fencesIn(lines: readonly string[]): Fence[] {
  const fences: Fence[] = [];
  let open: { first: number; mark: string } | null = null;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.length < 3 || !(line.includes("```") || line.includes("~~~"))) continue;
    const [, mark = "", said = ""] = FENCE.exec(line) ?? [];
    if (!mark) continue;
    // One with words after it only opens, and one with more ticks after it is code in a line.
    if (!open) open = mark[0] === "`" && said.includes("`") ? null : { first: at, mark };
    else if (mark[0] === open.mark[0] && mark.length >= open.mark.length && !said.trim()) {
      fences.push({ first: open.first, last: at, closed: true });
      open = null;
    }
  }
  if (open) fences.push({ first: open.first, last: lines.length, closed: false });
  return fences;
}

/** Lines of a file, or what a command printed, that only look like a list: a diff, YAML, the branches of git. */
function onlyLooks(run: readonly Parsed[], before: string | undefined, after: string | undefined, numbers: ReadonlySet<number>): boolean {
  const first = run[0]!;
  const beside = [before, after];
  if (first.width >= CODE_INDENT && !/^\t/.test(first.indent)) return true;
  if (run.length === 1 && first.number !== null && first.number !== 1 && !numbers.has(first.number - 1)) return true;
  if (first.number !== null) return false;
  if (beside.some((line) => line !== undefined && /^(?:\+|@@)/.test(line))) return true;
  if (after !== undefined && /^\s+[\w-]+:(?:\s|$)/.test(after)) return true;
  return run.length === 1 && first.marker === "*" && beside.some((line) => line !== undefined && /^ {2}\S/.test(line));
}

/** The text's list items, in runs of lines that follow one another. An empty line, any other line and code end a run. */
function listRuns(lines: readonly string[], fences = fencesIn(lines)): Parsed[][] {
  const runs: Parsed[][] = [];
  const numbers = new Set<number>();
  let run: Parsed[] = [];
  let first = 0;
  let fence = 0;
  let lineStart = 0;
  const end = (at: number) => {
    if (run.length > 0 && !onlyLooks(run, lines[first - 1], lines[at], numbers)) {
      runs.push(run);
      for (const { number } of run) if (number !== null) numbers.add(number);
    }
    run = [];
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    while (fences[fence] && at > fences[fence]!.last) fence += 1;
    const code = fences[fence] !== undefined && at >= fences[fence]!.first;
    const item = code ? null : parse(line, lineStart);
    if (item) {
      if (run.length === 0) first = at;
      run.push(item);
    } else if (run.length > 0) end(at);
    lineStart += line.length + 1;
  }
  end(lines.length);
  return runs;
}

type Level = {
  width: number;
  /** What tells one list from the next at the same indent: the bullet, or a number's `.` or `)`. */
  kind: string;
  next: number;
  digits: number;
};

/** A list item as the lists around it place it. */
type Placed = Parsed & { /** How many lists it is in, but for its own. */ depth: number; /** The number its place in its list gives it; null on a bullet. */ ordinal: number | null; /** How many figures the longest number of its list has. */ digits: number };

/**
 * Places a run's items in their lists. A deeper indent opens a list inside the item above; a new bullet
 * or separator at the same indent starts a new list, as Markdown reads it. A list inside another counts
 * from 1, and an outermost one from its first item's own number (or from `start`, for the run's first).
 */
function placeRun(run: Parsed[], start: number | null = null): Placed[] {
  const stack: Level[] = [];
  const placed = run.map((item, index) => {
    while (stack.length > 0 && stack.at(-1)!.width > item.width) stack.pop();
    const kind = item.number === null ? item.marker : item.delim;
    let level = stack.at(-1);
    if (!level || level.width < item.width || level.kind !== kind) {
      if (level?.width === item.width) stack.pop();
      const first = stack.length > 0 ? 1 : ((index === 0 ? start : null) ?? item.number ?? 1);
      level = { width: item.width, kind, next: first, digits: 0 };
      stack.push(level);
    }
    const ordinal = item.number === null ? null : level.next++;
    if (item.number !== null) level.digits = Math.max(level.digits, item.marker.length - 1);
    return { item, ordinal, level, depth: stack.length - 1 };
  });
  return placed.map(({ item, ordinal, level, depth }) => ({ ...item, depth, ordinal, digits: level.digits }));
}

/** A line of a list, as it is drawn. */
export type DrawnItem = {
  /** How much of the line is its indent and its mark. */
  opens: number;
  depth: number;
  /** Its number as it was written, or none for a bullet. */
  label: string;
  digits: number;
  /** A task's box. */
  box: "open" | "done" | null;
};

/** What a text is made of, by its lines from 0. The rest are only words. */
export type Layout = { items: ReadonlyMap<number, DrawnItem>; fences: readonly Fence[] };

export function layoutOf(lines: readonly string[]): Layout {
  const fences = fencesIn(lines);
  const items = new Map<number, DrawnItem>();
  let at = 0;
  let from = 0;
  for (const run of listRuns(lines, fences))
    for (const { lineStart, contentStart, depth, number, marker, digits, gap } of placeRun(run)) {
      while (from < lineStart) from += lines[at++]!.length + 1;
      const box = /\[([ xX])\]/.exec(gap)?.[1];
      items.set(at, { opens: contentStart - lineStart, depth, label: number === null ? "" : marker, digits, box: box === undefined ? null : box === " " ? "open" : "done" });
    }
  return { items, fences };
}

const runsOf = (text: string) => listRuns(text.split("\n"));
const holds = (run: Parsed[], at: number) => at >= run[0]!.lineStart && at <= run.at(-1)!.lineEnd;

/** The list item on the line that holds `at`, or null if that line is none. */
export function listItemAt(text: string, at: number): ListItem | null {
  return runsOf(text).find((run) => holds(run, at))?.find(({ lineEnd }) => at <= lineEnd) ?? null;
}

/** The number the run of list items at `at` starts from, or null where there is none. */
export function listStart(text: string, at: number): number | null {
  return runsOf(text).find((run) => holds(run, at))?.[0]?.number ?? null;
}

/**
 * The changes that make each numbered item's number its place in its list, in the runs of list items
 * that hold one of the `at` positions. `start` is the number the first of them counted from before the
 * edit, so taking a list's first item away does not move where the list starts.
 */
export function renumber(text: string, at: readonly number[], start: number | null = null): Change[] {
  const changes: Change[] = [];
  for (const run of runsOf(text)) {
    if (!at.some((pos) => holds(run, pos))) continue;
    for (const line of placeRun(run, start)) {
      if (line.ordinal === null || line.ordinal === line.number) continue;
      const from = line.lineStart + line.indent.length;
      changes.push({ from, to: from + line.marker.length - 1, insert: String(line.ordinal) });
    }
  }
  return changes;
}

function lineBounds(text: string, at: number): { lineStart: number; lineEnd: number } {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const newline = text.indexOf("\n", at);
  return { lineStart, lineEnd: newline === -1 ? text.length : newline };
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

const INDENT = "  ";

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
      while (stack.length > 0 && stack.at(-1)!.was >= item.width) stack.pop();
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
  for (const run of runsOf(text)) {
    // Out, the move starts at the first line that has somewhere to go: the unindented ones before it stay.
    const from = run.findIndex((item) => item.lineStart >= first && item.lineStart <= last && (direction === 1 || item.width > 0));
    if (from !== -1) changes.push(...moveItems(run, from, last, direction));
  }
  if (changes.length === 0) return null;
  const start = changes[0]!.from;
  const end = changes.at(-1)!.to;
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
