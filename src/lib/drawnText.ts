import { plain } from "./entities";
import { calloutOf, fenceOf, markdownReader, uncommented, type Token, type Tokens } from "./markdown";

/* Apart from chatFind.ts, which the window has from the start: this brings Markdown's reader with it, and is only for what a chat shows. */

/** What Markdown draws of a text (kit/Markdown.tsx), a stretch a line. */
export function drawnText(text: string): string {
  const lines: string[] = [];
  const read = (tokens: readonly Token[] = []) => tokens.forEach(one);
  const one = (token: Token) => {
    if (token.type === "list") return (token as Tokens.List).items.forEach((item) => read(item.tokens));
    if (token.type === "table") return [(token as Tokens.Table).header, ...(token as Tokens.Table).rows].flat().forEach((cell) => read(cell.tokens));
    if (token.type === "blockquote") return read((calloutOf(token as Tokens.Blockquote) ?? (token as Tokens.Blockquote)).tokens);
    if (token.type === "code") return void lines.push(...[fenceOf((token as Tokens.Code).lang).file ?? []].flat(), (token as Tokens.Code).text);
    // What a formula is drawn from is under it.
    if (token.type === "formula") return void lines.push(token.raw);
    if (token.type === "codespan" || token.type === "escape") return void lines.push((token as Tokens.Code).text);
    if (token.type === "html") {
      const rest = uncommented(token.raw);
      // What is left of a block is read again as Markdown, as it is drawn.
      if (rest !== token.raw && token.block) return read(markdownReader()(rest, false));
      return void (rest.trim() && lines.push(rest));
    }
    if (token.type === "image") return void lines.push(plain((token as Tokens.Image).text));
    if ("tokens" in token && token.tokens) return read(token.tokens);
    if (token.type === "text") lines.push(plain((token as Tokens.Text).text));
  };
  read(markdownReader()(text, false));
  return lines.join("\n");
}
