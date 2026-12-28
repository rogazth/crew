import type { Mention } from "./composing";

/** What goes with the words of a message and is not typed in them: something quoted from the chat, or a long text that was pasted. */
export type Extra = { id: string; kind: "quote" | "paste"; text: string };

/** From here on what is pasted is a thing of its own: it would push away what is being written. */
const LONG_LINES = 30;
const LONG_LETTERS = 3_000;

/** One line that ends in a break is one line. */
const linesOf = (text: string): number => text.replace(/\n+$/, "").split("\n").length;
export const isLongPaste = (text: string): boolean => text.length >= LONG_LETTERS || linesOf(text) >= LONG_LINES;

export function pasteName({ text }: Pick<Extra, "text">): string {
  const lines = linesOf(text);
  return `Pasted text, ${lines > 1 ? `${lines.toLocaleString("en-US")} lines` : `${text.length.toLocaleString("en-US")} characters`}`;
}

const quoted = (text: string) => text.replace(/^/gm, "> ").replace(/ $/gm, "");

/** The message as it is sent: what is quoted, what was written, and what was pasted. A command has to be the first thing said. */
export function withExtras(text: string, named: readonly Mention[], extras: readonly Extra[] = []): { text: string; named: readonly Mention[] } {
  const quotes = extras.filter(({ kind }) => kind === "quote").map((one) => quoted(one.text));
  const pastes = extras.filter(({ kind }) => kind === "paste").map((one) => one.text.replace(/^\n+|\s+$/g, ""));
  const before = text.startsWith("/") || quotes.length === 0 ? "" : `${quotes.join("\n\n")}\n\n`;
  const after = before ? pastes : [...quotes, ...pastes];
  return { text: `${before}${[text, ...after].filter(Boolean).join("\n\n")}`.trimEnd(), named: named.map((one) => ({ ...one, at: one.at + before.length })) };
}

/** What a message starts by quoting, and the rest of it. */
export function quotesOf(text: string): { quotes: string[]; rest: string } {
  const quotes: string[] = [];
  let rest = text;
  for (let found; (found = /^(?:>(?: .*)?(?:\n|$))+/.exec(rest)); ) {
    // Without a line between them, what follows goes on with the quote's paragraph, or it was no quote.
    const next = rest.slice(found[0].length);
    if (next && !next.startsWith("\n")) break;
    quotes.push(found[0].trimEnd().replace(/^> ?/gm, ""));
    rest = next.replace(/^\n+/, "");
  }
  return { quotes, rest };
}
