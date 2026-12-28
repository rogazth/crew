import type { Token, TokenizerAndRendererExtension, Tokens } from "marked";

/** What a note at the foot says. It stands where it was written, and is drawn at the end. */
export type Footnote = Tokens.Generic & { type: "footnote"; label: string; tokens: Token[] };
/** Where a text sends to one. */
export type FootnoteRef = Tokens.Generic & { type: "footnoteRef"; label: string };

const LABEL = String.raw`\[\^([^\]\[\s]+)\]`;
/** What starts something else, and so does not go on with the line before it. */
const OTHER = String.raw`[ \t]*(?:\n|$)| {4}|\t| {0,3}(?:\[\^[^\]\s]+\]:|#{1,6}[ \t]|\x60{3}|~{3}|>|[-*+][ \t]|\d+[.)][ \t]|\$\$)`;
/** Its line, those that go on with it, and those set in four, which are its own whatever is between them. */
const NOTE = new RegExp(String.raw`^ {0,3}${LABEL}:[ \t]*([^\n]*(?:\n+(?: {4}|\t)[^\n]*|\n(?!${OTHER})[^\n]+)*)(?:\n+|$)`);
const REF = new RegExp(String.raw`^${LABEL}(?!\()`);

/** How `marked` reads them. */
export const footnotes: TokenizerAndRendererExtension[] = [
  {
    name: "footnote",
    level: "block",
    // Where a paragraph ends for one of them.
    start: (text) => {
      const at = /\n {0,3}\[\^[^\]\s]+\]:/.exec(text)?.index;
      return at === undefined ? undefined : at + 1;
    },
    tokenizer(text) {
      const found = NOTE.exec(text);
      if (!found) return undefined;
      return { type: "footnote", raw: found[0], label: keyOf(found[1]!), tokens: this.lexer.blockTokens(found[2]!.replace(/^(?: {4}|\t)/gm, ""), []) };
    },
  },
  {
    name: "footnoteRef",
    level: "inline",
    start: (text) => {
      const at = text.indexOf("[^");
      return at < 0 ? undefined : at;
    },
    tokenizer(text) {
      const found = REF.exec(text);
      return found ? { type: "footnoteRef", raw: found[0], label: keyOf(found[1]!) } : undefined;
    },
  },
];

const keyOf = (label: string) => label.toLowerCase();

export type Footnotes = { /** The number each goes by, in the order they are sent to. */ numbers: Map<string, number>; /** Those something sends to. */ sent: Set<string>; notes: { label: string; number: number; tokens: Token[] }[] };

/**
 * The notes of a text. One that is not there keeps its number, which leads nowhere; unless its name is no number either, as in the `[^a-z]` of a
 * pattern: that is only letters, once no more is coming (`growing`).
 */
export function footnotesOf(blocks: readonly Token[], growing: boolean): Footnotes {
  const held = new Map<string, Token[]>();
  const sent = new Set<string>();
  const read = (tokens: readonly Token[]) => {
    for (const token of tokens) {
      if (token.type === "footnoteRef") sent.add((token as FootnoteRef).label);
      else if (token.type === "footnote") {
        const { label, tokens: said } = token as Footnote;
        if (!held.has(label)) held.set(label, said);
      } else if (token.type === "list") (token as Tokens.List).items.forEach((item) => read(item.tokens));
      else if (token.type === "table") [(token as Tokens.Table).header, ...(token as Tokens.Table).rows].flat().forEach((cell) => read(cell.tokens));
      else if ("tokens" in token && token.tokens) read(token.tokens);
    }
  };
  read(blocks);
  // One note can send to another. The list grows as it is gone through.
  for (const label of sent) read(held.get(label) ?? []);
  const numbered = [...sent].filter((label) => growing || held.has(label) || /^\d+$/.test(label));
  // Nothing sends to these, and what they say is said all the same.
  const labels = [...numbered, ...[...held.keys()].filter((label) => !sent.has(label))];
  const numbers = new Map(labels.map((label, at) => [label, at + 1]));
  return { numbers, sent, notes: labels.flatMap((label) => (held.has(label) ? [{ label, number: numbers.get(label)!, tokens: held.get(label)! }] : [])) };
}
