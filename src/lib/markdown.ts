import { Lexer, type Token, type TokensList } from "marked";

export type { Token, Tokens } from "marked";

/**
 * Reads a text that grows as the blocks it is made of. Each new version reads again only its last two blocks: more text can still
 * change those, and nothing before them. A block that did not change is the same object, so what draws it can tell.
 */
export function markdownReader(): (text: string, growing: boolean) => Token[] {
  let read = "";
  let drawn: Token[] = [];
  /** What no text to come can change, and how much of the text that is. */
  let settled: Token[] = [];
  let upTo = 0;
  let links: TokensList["links"] = {};

  const lex = (from: number, growing: boolean) => {
    const lexer = new Lexer();
    Object.assign(lexer.tokens.links, links);
    const tokens = lexer.lex(growing ? mended(read.slice(from)) : read.slice(from));
    const known = Object.keys(links).length;
    links = tokens.links;
    return { tokens: [...tokens], defined: from > 0 && Object.keys(links).length > known };
  };

  const restart = () => {
    drawn = [];
    settled = [];
    upTo = 0;
  };

  return (written, growing) => {
    const text = written.replace(/\r\n?/g, "\n");
    if (!text.startsWith(read)) {
      restart();
      links = {};
    }
    read = text;
    let next = lex(upTo, growing);
    // A link's address may come after the words that use it.
    if (next.defined) {
      restart();
      next = lex(0, growing);
    }
    const { tokens } = next;
    const open = tokens.flatMap((token, at) => (token.type === "space" ? [] : [at])).at(-2) ?? 0;
    const held = drawn;
    const done = settled.length;
    drawn = [...settled, ...tokens.map((token, at) => (same(held[done + at], token) ? held[done + at]! : token))];
    settled = drawn.slice(0, done + open);
    upTo += tokens.slice(0, open).reduce((length, token) => length + token.raw.length, 0);
    return drawn;
  };
}

const same = (held: Token | undefined, token: Token) => held?.type === token.type && held.raw === token.raw;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Whether a block of code has its closing fence, so that no more of it is coming. */
export function fenceClosed(raw: string): boolean {
  const lines = raw.trimEnd().split("\n");
  const open = FENCE.exec(lines[0]!)?.[1];
  const close = lines.length > 1 ? lines.at(-1)!.trim() : "";
  return Boolean(open) && close.startsWith(open!) && close === open![0]!.repeat(close.length);
}

/** Whether the text ends inside a fence, where everything is code. */
function inFence(text: string): boolean {
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (!mark) continue;
    if (open === null) open = mark;
    else if (mark[0] === open[0] && mark.length >= open.length) open = null;
  }
  return open !== null;
}

/**
 * The text as it will read once what it is in the middle of is written: a bold or a code that was opened is closed, a link shows its
 * words, and a line of dashes does not turn the one over it into a title for a moment.
 */
export function mended(text: string): string {
  if (inFence(text)) return text;
  const from = text.lastIndexOf("\n\n") + 1;
  let last = text.slice(from).replace(/\n {0,3}(?:-+|=+|[*+]|\d+[.)])[ \t]*$/, "");
  if (count(last, /`/g) % 2 === 1) return text.slice(0, from) + (last.endsWith("`") ? last.slice(0, -1) : `${last}\``);
  last = last.replace(/!?\[([^\]\n]*)(?:\](?:\([^)\n]*)?)?$/, (whole, words: string) => (/^\[[ xX]?\]?$/.test(whole) ? "" : words));
  if (count(last, /\*\*/g) % 2 === 1) last = last.endsWith("**") ? last.slice(0, -2) : `${last.replace(/\*$/, "")}**`;
  return text.slice(0, from) + last;
}

const count = (text: string, what: RegExp) => text.match(what)?.length ?? 0;

const COMMENT = /<!--(?:>|->|[\s\S]*?-->)/g;

/** What is left of a stretch of HTML once its comments are out. */
export const uncommented = (raw: string): string => raw.replace(COMMENT, "");

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "\u2014", ndash: "\u2013",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "\u00b7", times: "×", deg: "°", euro: "€", rarr: "→", larr: "←", uarr: "↑", darr: "↓", check: "✓",
}; // prettier-ignore

/** `&amp;` and its like, as the letters they stand for. */
export function plain(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name] ?? whole;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
