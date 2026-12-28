import type { TokenizerAndRendererExtension, Tokens } from "marked";

/** A formula in a text. `block`: it stands on lines of its own. `raw` is as it was written, with its marks. */
export type Formula = Tokens.Generic & { type: "formula"; text: string; block: boolean };

/** No blank line in it: there a paragraph ends, and what opened it was no formula. */
const INSIDE = String.raw`((?:(?!\n[ \t]*\n)[\s\S])+?)`;
const BLOCK = new RegExp(String.raw`^ {0,3}(?:\$\$${INSIDE}\$\$|\\\[${INSIDE}\\\])[ \t]*(?:\n+|$)`);
const LINE = new RegExp(String.raw`^(?:\$\$${INSIDE}\$\$|\\\(${INSIDE}\\\)|\\\[${INSIDE}\\\])`);
/** One dollar at each end, with nothing blank inside of them, and no letter or number after. */
const SINGLE = /^\$(?![\s$])((?:\\.|[^\\$\n])*?[^\s\\$])\$(?![\p{L}\p{N}$])/u;

/** A power, or a small letter under another one. */
const RAISED = /[\w)}\]|]\^[\w{\\(+*-]|(?:^|[^A-Za-z])[A-Za-z]_[\w{\\]|[)}\]]_[\w{\\]/;
const LONG_WORD = /[A-Za-z]{2,}/;

/**
 * Whether what is between two dollars can only be a formula. "$5 and $10" are prices, and `$HOME` a name: with no command, power or index in it,
 * it has to be letters that stand alone, and more than one only with something done to them.
 */
export function isFormula(text: string): boolean {
  if (/\\[a-z]{2,}/i.test(text)) return true;
  const words = text.replace(/\\[a-z]+/gi, "");
  if (RAISED.test(text)) return !/[A-Za-z]{4,} +[A-Za-z]{2,}/.test(words);
  if (LONG_WORD.test(words) || !/^[\w\s+\-*/=<>().,!|']+$/.test(text) || !/[A-Za-z]/.test(text)) return false;
  return /^[A-Za-z]'*$/.test(text) || /[+\-*/=<>()]/.test(text);
}

const formula = (raw: string, text: string, block: boolean): Formula => ({ type: "formula", raw, text: text.trim(), block });
const inside = (found: RegExpExecArray) => found[1] ?? found[2] ?? found[3] ?? "";

/** How `marked` reads them. Code is read before them, so what is in it stays as it is. */
export const formulas: TokenizerAndRendererExtension[] = [
  {
    name: "formula",
    level: "block",
    // Where a paragraph ends for one of them.
    start: (text) => {
      const at = /\n {0,3}(?:\$\$|\\\[)/.exec(text)?.index;
      return at === undefined ? undefined : at + 1;
    },
    tokenizer(text) {
      const found = BLOCK.exec(text);
      return found && inside(found).trim() ? formula(found[0], inside(found), true) : undefined;
    },
  },
  {
    name: "formulaInLine",
    level: "inline",
    start: (text) => {
      const at = /\$|\\[([]/.exec(text)?.index;
      return at;
    },
    tokenizer(text) {
      if (text[0] !== "$" && text[0] !== "\\") return undefined;
      const found = LINE.exec(text);
      if (found && inside(found).trim()) return formula(found[0], inside(found), false);
      const single = SINGLE.exec(text);
      return single && isFormula(single[1]!) ? formula(single[0], single[1]!, false) : undefined;
    },
  },
];
