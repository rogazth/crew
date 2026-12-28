import { Lexer, walkTokens, type Tokens } from "marked";
import { plain } from "./entities";
import { isFileHref } from "./pictures";

/** The files a text shows as pictures, in order. */
export function picturesIn(text: string): { href: string; words: string }[] {
  if (!text.includes("![")) return [];
  const found: { href: string; words: string }[] = [];
  walkTokens(new Lexer().lex(text), (token) => {
    if (token.type !== "image") return;
    const { href, text } = token as Tokens.Image;
    if (isFileHref(plain(href))) found.push({ href: plain(href), words: plain(text) });
  });
  return found;
}
