/**
 * How a file writes its lines, apart from what they say. A change of its text leaves this as it was: a file from Windows keeps its line ends,
 * and one with no line end after its last line does not get one.
 */
export type Shape = {
  /** It starts with a byte order mark. */
  mark: boolean;
  /** What ends each line. With several kinds in one file it is "\n", and the "\r" of the others stay in the lines they end. */
  end: "\n" | "\r\n" | "\r";
};

const MARK = "\u{feff}";

export function openText(raw: string): Shape & { text: string } {
  const mark = raw.startsWith(MARK);
  const text = mark ? raw.slice(1) : raw;
  return { mark, end: endOf(text), text };
}

function endOf(text: string): Shape["end"] {
  if (!text.includes("\r")) return "\n";
  if (/(?:^|[^\r])\n|\r(?!\n)/.test(text)) return text.includes("\n") ? "\n" : "\r";
  return "\r\n";
}

export const closeText = (lines: Iterable<string>, { mark, end }: Shape): string => (mark ? MARK : "") + [...lines].join(end);

/** Whether a program wrote it for programs: what no text has. */
export const isBinary = (raw: string): boolean => raw.includes("\0");

/** How one more level is indented in that text: as most of its lines are. */
export function indentIn(text: string): string {
  const seen = new Map<string, number>();
  let before = "";
  for (const line of text.slice(0, 60_000).split("\n", 1000)) {
    const own = /^[ \t]*/.exec(line)![0];
    if (own.length === line.length) continue;
    // Only what is one level more than the line over it says how much a level is.
    const step = own.startsWith("\t") ? "\t" : own.startsWith(before) ? own.slice(before.length) : "";
    if (step === "\t" || (/^ +$/.test(step) && step.length > 1 && step.length <= 8)) seen.set(step, (seen.get(step) ?? 0) + 1);
    before = own;
  }
  return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "  ";
}

/** Tells a text from another without keeping it (cyrb53). crewd stamps a file the same way before it writes over it (crates/crew-core/src/files/write.rs). */
export function stampOf(raw: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let at = 0; at < raw.length; at += 1) {
    const letter = raw.charCodeAt(at);
    a = Math.imul(a ^ letter, 2654435761);
    b = Math.imul(b ^ letter, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${raw.length}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
