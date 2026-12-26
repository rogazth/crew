/**
 * What a person decides from must not read as something else than it is. A character that shows nothing, moves the ones around it or writes over
 * them is drawn as its code, `[U+202E]`, and a long run of blank says how long it is. Only for the eye: what goes back to an agent is never this.
 */

const hex = (char: string) => char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");

/** Controls but the tab and the line's end, line separators, what Unicode says to draw as nothing, the blank braille cell, and a fifth accent on one letter. */
const HIDDEN = String.raw`[[\p{Cc}--[\t\n]]\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{FFF9}-\u{FFFB}\u{2800}]|(?<=\p{M}{4})\p{M}`;
/** Letters that are joined, or kept from it, with an invisible one between them. */
const JOINS = String.raw`[\p{sc=Arab}\p{sc=Syrc}\p{sc=Deva}\p{sc=Beng}\p{sc=Guru}\p{sc=Gujr}\p{sc=Orya}\p{sc=Taml}\p{sc=Telu}\p{sc=Knda}\p{sc=Mlym}\p{sc=Sinh}\p{sc=Khmr}]`;
/** Where they belong: in an emoji, after one, and in the scripts that write with them. */
const FINE = String.raw`\p{RGI_Emoji}|(?<=\p{Extended_Pictographic})[\u{FE0E}\u{FE0F}]|(?<=${JOINS}\p{M}?)[\u{200C}\u{200D}](?=${JOINS})`;

const ANY = new RegExp(HIDDEN, "v");
const EACH = new RegExp(`${FINE}|(${HIDDEN})\\1*`, "gv");
const SPACES = /[\t\p{Zs}]{80,}/gu;
/** A space that a shell takes for a letter. */
const ODD_SPACE = new RegExp(String.raw`[\p{Zs}--[ ]]`, "gv");

export type Close = {
  /** For a command: every space but the plain one is said. */
  spaces?: boolean;
  /** For two texts that differ only in their blanks: all of them are drawn. */
  blanks?: boolean;
};

const coded = (all: string, char: string | undefined) => {
  if (char === undefined) return all;
  const times = all.length / char.length;
  return times === 1 ? `[U+${hex(char)}]` : `[U+${hex(char)}, ${times} times]`;
};

/** A text as it is, whatever it holds. */
export function seen(text: string, { spaces = false, blanks = false }: Close = {}): string {
  // A line that ends as in Windows is no trick.
  const lines = blanks ? text : text.replaceAll("\r\n", "\n");
  const shown = (ANY.test(lines) ? lines.replace(EACH, coded) : lines).replace(SPACES, (run) => `[${run.length} spaces]`);
  if (blanks) return shown.replaceAll(" ", "\u00b7").replaceAll("\t", "\u2192\t").replace(ODD_SPACE, (char) => coded(char, char));
  return spaces ? shown.replace(ODD_SPACE, (char) => coded(char, char)) : shown;
}

/** One that belongs in a line, as a file's name: its line ends are said too. */
export const seenInLine = (text: string): string => seen(text).replaceAll("\n", "[U+000A]");

/** Blank lines in a row that are told by their number. */
const EMPTY_FROM = 4;

/** A text in the pieces a card draws. `empty`: so many lines with nothing in them. */
export type Piece = { text: string } | { empty: number };

export function piecesOf(shown: string): Piece[] {
  const pieces: Piece[] = [];
  let held: string[] = [];
  let blank: string[] = [];
  const put = () => {
    if (held.length > 0) pieces.push({ text: held.join("\n") });
    held = [];
  };
  const rest = () => {
    if (blank.length >= EMPTY_FROM) {
      put();
      pieces.push({ empty: blank.length });
    } else held.push(...blank);
    blank = [];
  };
  for (const line of shown.split("\n")) {
    if (line.trim() === "") blank.push(line);
    else {
      rest();
      held.push(line);
    }
  }
  rest();
  put();
  return pieces;
}
