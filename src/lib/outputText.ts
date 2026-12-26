/**
 * What a command writes, as lines to read: no terminal. Colours are kept as the window's own few inks, the escapes that move the
 * cursor are dropped, and a carriage return writes its line again.
 */

/** How a stretch of a line is drawn. */
export type Ink = "plain" | "strong" | "dim" | "bad" | "info";
export type Span = { text: string; ink: Ink; bold: boolean };

/** A line with no end is cut here: a command that prints dots for hours is still lines. */
const LONGEST = 4000;

/** The sixteen colours: red failed, blue and cyan are news, grey steps back, and any other only stands out. */
const COLOURS: readonly Ink[] = ["dim", "bad", "strong", "strong", "info", "strong", "info", "plain"];

/** Of the 256 colours or of a whole one, the nearest of those by its hue. */
function inkOf(red: number, green: number, blue: number): Ink {
  const most = Math.max(red, green, blue);
  const least = Math.min(red, green, blue);
  if (most - least < 40) return most < 150 ? "dim" : "plain";
  if (most === blue) return "info";
  return most === red && green < red * 0.55 ? "bad" : "strong";
}

function indexed(at: number): Ink {
  if (at < 16) return COLOURS[at % 8]!;
  if (at >= 232) return at < 244 ? "dim" : "plain";
  const step = (part: number) => (part ? 55 + part * 40 : 0);
  return inkOf(step(Math.floor((at - 16) / 36)), step(Math.floor((at - 16) / 6) % 6), step((at - 16) % 6));
}

// A control sequence, an operating system one (a title, a link) up to its end, or a lone escape.
// eslint-disable-next-line no-control-regex
const ESCAPE = /^\x1b(?:\[([0-?]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|[ -/]*[0-OQ-WYZ\\`-~])/;
// What is not text: a tab is.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0a-\x1f\x7f]/;
// eslint-disable-next-line no-control-regex
const RAW = /[\x00-\x08\x0b-\x1f\x7f]/;
/** An escape that never ends is not one. */
const LONGEST_ESCAPE = 4096;

/** Reads the output as it comes, in pieces cut anywhere. */
export class OutputReader {
  /** An escape that is not whole yet. */
  private rest = "";
  private line: Span[] = [];
  private length = 0;
  /** The next words write the line again. */
  private again = false;
  private ink: Ink = "plain";
  private dim = false;
  private bold = false;

  /** The lines that ended in this piece, and the one it leaves unfinished. */
  read(piece: string): { lines: Span[][]; open: Span[] } {
    const text = this.rest + piece;
    this.rest = "";
    const lines: Span[][] = [];
    let at = 0;
    while (at < text.length) {
      const next = text.slice(at).search(CONTROL);
      const end = next < 0 ? text.length : at + next;
      if (end > at) this.put(text.slice(at, end), lines);
      at = end;
      if (at === text.length) break;
      const code = text[at]!;
      if (code === "\x1b") {
        const escape = ESCAPE.exec(text.slice(at, at + LONGEST_ESCAPE));
        if (!escape) {
          if (text.length - at < LONGEST_ESCAPE) {
            this.rest = text.slice(at);
            break;
          }
          at++;
          continue;
        }
        this.obey(escape[2], escape[1] ?? "");
        at += escape[0].length;
        continue;
      }
      if (code === "\n") this.end(lines);
      else if (code === "\r") this.again = true;
      else if (code === "\b") this.back();
      at++;
    }
    return { lines, open: [...this.line] };
  }

  private put(words: string, lines: Span[][]) {
    if (this.again) this.clear();
    if (this.length + words.length > LONGEST && this.length > 0) this.end(lines);
    for (let from = 0; from < words.length; from += LONGEST) {
      if (from > 0) this.end(lines);
      const text = words.slice(from, from + LONGEST);
      const ink = this.dim ? "dim" : this.ink;
      const last = this.line.at(-1);
      // A new one each time: the ones given out are not changed after.
      if (last?.ink === ink && last.bold === this.bold) this.line[this.line.length - 1] = { ...last, text: last.text + text };
      else this.line.push({ text, ink, bold: this.bold });
      this.length += text.length;
    }
  }

  private end(lines: Span[][]) {
    lines.push(this.line);
    this.clear();
  }

  private clear() {
    this.line = [];
    this.length = 0;
    this.again = false;
  }

  private back() {
    const last = this.line.at(-1);
    if (!last) return;
    this.line.pop();
    this.length--;
    if (last.text.length > 1) this.line.push({ ...last, text: last.text.slice(0, -1) });
  }

  private obey(kind: string | undefined, params: string) {
    if (kind === "m") this.style(params);
    // The two ways of going back to the start of a line, or of wiping it, that are not a carriage return.
    else if ((kind === "G" && Number(params || 1) <= 1) || (kind === "K" && params === "2")) this.again = true;
  }

  private style(params: string) {
    const codes = params.split(/[;:]/).map(Number);
    for (let at = 0; at < codes.length; at++) {
      const code = codes[at]!;
      if (code === 0) [this.ink, this.dim, this.bold] = ["plain", false, false];
      else if (code === 1) this.bold = true;
      else if (code === 2) this.dim = true;
      else if (code === 22) this.bold = this.dim = false;
      else if (code >= 30 && code <= 37) this.ink = COLOURS[code - 30]!;
      else if (code >= 90 && code <= 97) this.ink = COLOURS[code - 90]!;
      else if (code === 39) this.ink = "plain";
      else if (code === 38 || code === 48) {
        const whole = codes[at + 1] === 2;
        const ink = whole ? inkOf(codes[at + 2] ?? 0, codes[at + 3] ?? 0, codes[at + 4] ?? 0) : indexed(codes[at + 2] ?? 7);
        // Nothing has a ground of its own here.
        if (code === 38) this.ink = ink;
        at += whole ? 4 : 2;
      }
    }
  }
}

/** Lines as the fewest stretches of one ink, `end` after each line. */
export function stretches(lines: readonly Span[][], end = "\n"): Span[] {
  const all: Span[] = [];
  const add = (text: string, { ink, bold }: Omit<Span, "text">) => {
    const last = all.at(-1);
    if (last?.ink === ink && last.bold === bold) last.text += text;
    else all.push({ text, ink, bold });
  };
  for (const line of lines) {
    for (const span of line) add(span.text, span);
    if (end) add(end, all.at(-1) ?? { ink: "plain", bold: false });
  }
  return all;
}

/** A whole output. One with nothing to obey in it is as it is. */
export function inked(text: string): Span[] {
  if (!RAW.test(text)) return [{ text, ink: "plain", bold: false }];
  const { lines, open } = new OutputReader().read(text);
  return [...stretches(lines), ...stretches([open], "")];
}
