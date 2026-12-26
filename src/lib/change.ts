import type { AskPart } from "./askView";
import { piecesOf, seen, type Piece } from "./seen";

/** The indentation every line has: without it, code starts at the edge however deep it is in its file. */
function edgeOf(texts: readonly string[]): string {
  let edge: string | null = null;
  for (const line of texts.flatMap((text) => text.split("\n"))) {
    if (!line.trim()) continue;
    edge ??= /^[ \t]*/.exec(line)![0];
    while (!line.startsWith(edge)) edge = edge.slice(0, -1);
  }
  return edge ?? "";
}

const marked = (text: string, mark: string) =>
  text
    .split("\n")
    .map((line) => `${mark} ${line}`)
    .join("\n");

/** What goes away and what comes, line by line. What the sides share at their edges is left out, never what they differ in. */
export function sidesSeen(parts: readonly AskPart[]): { old: boolean; pieces: Piece[] }[] {
  const ended = parts.every(({ text }) => text.endsWith("\n"));
  const edge = edgeOf(parts.map(({ text }) => text));
  return parts.map(({ text, old = false }, at) => {
    const other = parts[old ? at + 1 : at - 1];
    // Only its blanks change, so they are drawn: otherwise the two would read the same.
    const blanks = other !== undefined && Boolean(other.old) !== old && other.text.replace(/\s/g, "") === text.replace(/\s/g, "");
    const lines = (ended ? text.replace(blanks ? /\n$/ : /\r?\n$/, "") : text).split("\n").map((line) => (line.startsWith(edge) ? line.slice(edge.length) : line.trimStart()));
    const mark = old ? "\u2212" : "+";
    return { old, pieces: piecesOf(seen(lines.join("\n"), { blanks })).map((piece) => ("text" in piece ? { text: marked(piece.text, mark) } : piece)) };
  });
}
