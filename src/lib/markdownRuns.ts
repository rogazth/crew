export type Run = { kind: "prose" | "wide"; text: string };

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE = /^ {0,3}>/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const IMAGE_ONLY = /^ {0,3}!\[[^\]]*\]\([^)]*\)\s*$/;
const TABLE_DIVIDER = /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
/** A bot's "new bubble": three or more hyphens from column 0 and nothing after them but spaces. */
const CUT = /^-{3,}[ \t]*$/;
/** A last line that is still only marker characters: it may turn into `---`, a `- item` or `***`. */
const PARTIAL_MARK = /^ {0,3}[-*_ \t]+$/;

export type RunOptions = {
  /** A bot's chat: a `---` line cuts the text into bubbles instead of drawing a rule. */
  bot?: boolean;
  /** The text is still arriving: its last line is held while it could still become a separator. */
  streaming?: boolean;
};

function closesFence(line: string, marker: string): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return match !== null && match[1]![0] === marker[0] && match[1]!.length >= marker.length;
}

/**
 * Splits a message into prose runs and the blocks that need the whole column:
 * fences, quotes, tables, rules and lone images, an image's neighbours (blank
 * lines between them or not) going with it into one row. Works on lines rather than
 * the parser's blocks so a fence inside a list still breaks out. Fences
 * indented four or more spaces stay in the prose, as do lazy quote lines.
 */
export function groupRuns(text: string, options: RunOptions = {}): Run[] {
  const { bot = false, streaming = false } = options;
  const lines = bot && streaming ? withoutPartialMark(text.split("\n")) : text.split("\n");
  const runs: Run[] = [];
  let prose: string[] = [];
  const push = (chunk: string[]) => {
    if (chunk.some((line) => line.trim() !== "")) runs.push({ kind: "prose", text: chunk.join("\n") });
  };
  const flush = () => {
    push(prose);
    prose = [];
  };
  // Headings that close a run caption the wide block after it, so they leave the bubble.
  const flushWide = (block: string) => {
    let cut = prose.length;
    while (cut > 0 && prose[cut - 1]!.trim() === "") cut--;
    while (cut > 0 && HEADING.test(prose[cut - 1]!)) cut--;
    if (cut < prose.length && prose.slice(0, cut).some((line) => line.trim() !== "")) {
      push(prose.slice(0, cut));
      prose = prose.slice(cut);
    }
    flush();
    runs.push({ kind: "wide", text: block });
  };
  const wide = (from: number, to: number) => flushWide(lines.slice(from, to).join("\n"));
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !closesFence(lines[j]!, fence[1]!)) j++;
      wide(i, Math.min(j + 1, lines.length));
      i = j + 1;
      continue;
    }
    if (QUOTE.test(line)) {
      let j = i + 1;
      while (j < lines.length && QUOTE.test(lines[j]!)) j++;
      wide(i, j);
      i = j;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]!)) {
      let j = i + 2;
      while (j < lines.length && lines[j]!.trim() !== "") j++;
      wide(i, j);
      i = j;
      continue;
    }
    // In a bot's chat the separator cuts with or without a blank line before it: under a text line it would
    // otherwise be a setext heading. Leading, trailing and repeated ones leave no empty run.
    if (bot && CUT.test(line)) {
      flush();
      i++;
      continue;
    }
    // A run of dashes under a text line is a setext heading, not a rule.
    const afterBlank = i === 0 || lines[i - 1]!.trim() === "";
    if (afterBlank && IMAGE_ONLY.test(line)) {
      const images = [line];
      let j = i + 1;
      for (let k = j; k < lines.length; k++) {
        if (lines[k]!.trim() === "") continue;
        if (!IMAGE_ONLY.test(lines[k]!)) break;
        images.push(lines[k]!);
        j = k + 1;
      }
      flushWide(images.join("\n"));
      i = j;
      continue;
    }
    if (afterBlank && RULE.test(line)) {
      wide(i, i + 1);
      i++;
      continue;
    }
    prose.push(line);
    i++;
  }
  flush();
  return runs;
}

/** A run that is only headings labels the wide block after it; it gets no bubble. */
export function isHeadingOnly(text: string): boolean {
  return text.split("\n").every((line) => line.trim() === "" || HEADING.test(line));
}

/**
 * While a bot's reply streams, its last line is held back if it is only marker characters:
 * `--` is not drawn and `---` waits for its newline, so a bubble never shows them or flashes
 * as a title. Inside an open fence the line is code and stays.
 */
function withoutPartialMark(lines: string[]): string[] {
  const last = lines[lines.length - 1];
  if (last === undefined || !PARTIAL_MARK.test(last)) return lines;
  let fence: string | null = null;
  for (const line of lines.slice(0, -1)) {
    if (fence === null) fence = FENCE.exec(line)?.[1] ?? null;
    else if (closesFence(line, fence)) fence = null;
  }
  return fence === null ? lines.slice(0, -1) : lines;
}

/**
 * A bot's reply as one text for places with no bubbles (a notification, the copy button): its
 * bubbles joined by a blank line, the separator gone. Fences are left whole.
 */
export function joinBubbles(text: string): string {
  const parts: string[][] = [[]];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    if (fence === null) {
      fence = FENCE.exec(line)?.[1] ?? null;
      if (fence === null && CUT.test(line)) {
        parts.push([]);
        continue;
      }
    } else if (closesFence(line, fence)) fence = null;
    parts[parts.length - 1]!.push(line);
  }
  return parts
    .map((part) => part.join("\n").trim())
    .filter((part) => part !== "")
    .join("\n\n");
}
