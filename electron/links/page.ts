import type { PageSays } from "../../src/lib/linkHost.ts";
import { plain } from "../../src/lib/entities.ts";

const LONGEST_TITLE = 200;
const LONGEST_DESCRIPTION = 400;

const TITLES = ["og:title", "twitter:title"];
const DESCRIPTIONS = ["og:description", "twitter:description", "description"];
const IMAGES = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"];

/** What is inside these is no part of what a page says of itself: code, and a drawing, which has a title of its own. */
const SKIPPED = new Set(["script", "style", "svg", "template", "textarea"]);

const SPACE = /[\s/]/;

type Tag = { name: string; has: Map<string, string>; end: number };

/** The tag that opens at a `<`. Null: there is none, or it never ends. One pass, however it is written: whoever wrote the page may want it slow. */
function tagAt(html: string, open: number): Tag | null {
  let at = open + 1;
  const until = (ends: (letter: string) => boolean) => {
    const from = at;
    while (at < html.length && !ends(html[at]!)) at += 1;
    return html.slice(from, at);
  };
  const name = until((letter) => letter === ">" || SPACE.test(letter)).toLowerCase();
  const has = new Map<string, string>();
  for (;;) {
    until((letter) => !SPACE.test(letter));
    if (at >= html.length) return null;
    if (html[at] === ">") return { name, has, end: at + 1 };
    // One that opens with "=" is a name with it, as browsers read it.
    const from = at;
    at += 1;
    until((letter) => letter === "=" || letter === ">" || SPACE.test(letter));
    const key = html.slice(from, at).toLowerCase();
    until((letter) => !/\s/.test(letter));
    let value = "";
    if (html[at] === "=") {
      at += 1;
      until((letter) => !/\s/.test(letter));
      const quote = html[at];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, at + 1);
        if (close < 0) return null;
        value = html.slice(at + 1, close);
        at = close + 1;
      } else value = until((letter) => letter === ">" || /\s/.test(letter));
    }
    if (!has.has(key)) has.set(key, value);
  }
}

/** What the head of a page says, by its name: the first of each. */
function headOf(html: string): Map<string, string> {
  const said = new Map<string, string>();
  const say = (key: string, value: string) => value.trim() && !said.has(key) && said.set(key, value);
  // Of the same length, so a place in one is the same in the other.
  const low = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  for (let at = low.indexOf("<"); at >= 0; at = low.indexOf("<", at)) {
    if (low.startsWith("<!--", at)) {
      const end = low.indexOf("-->", at + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    if (!/[a-z]/.test(low[at + 1] ?? "")) {
      at += 1;
      continue;
    }
    const tag = tagAt(html, at);
    if (!tag || tag.name === "body") break;
    at = tag.end;
    if (tag.name === "meta") say((tag.has.get("property") ?? tag.has.get("name") ?? "").trim().toLowerCase(), tag.has.get("content") ?? "");
    const isTitle = tag.name === "title";
    if (!isTitle && !SKIPPED.has(tag.name)) continue;
    const end = low.indexOf(`</${tag.name}`, at);
    if (end < 0) break;
    if (isTitle) say("title", html.slice(at, end));
    at = end + 2;
  }
  return said;
}

/** As one line of words. What turns the way they read, or is not a letter, goes: it could make them look like others. */
function lineOf(written: string, longest: number): string {
  const words = plain(written.slice(0, longest * 10))
    .replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ")
    // Half a letter.
    .replace(/\p{Cs}/gu, "\ufffd")
    .trim();
  const letters = [...words];
  return letters.length > longest ? `${letters.slice(0, longest).join("").trimEnd()}…` : words;
}

/** Its letters, in the writing it says it is in. */
export function lettersOf(body: Buffer, type: string): string {
  const said = /charset\s*=\s*["']?([\w-]+)/i;
  const label = (said.exec(type) ?? said.exec(body.toString("latin1", 0, 1024)))?.[1] ?? "utf-8";
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/** What a page says of itself: how Open Graph has it, how Twitter has it, and else its title. With no title it says nothing. */
export function saysOf(html: string, at: URL): PageSays | null {
  const said = headOf(html);
  const first = (keys: readonly string[]) => keys.map((key) => said.get(key)).find((value) => value !== undefined) ?? "";
  const title = lineOf(first([...TITLES, "title"]), LONGEST_TITLE);
  if (!title) return null;
  const image = plain(first(IMAGES)).trim();
  return { title, description: lineOf(first(DESCRIPTIONS), LONGEST_DESCRIPTION), image: image ? (URL.parse(image, at)?.href ?? null) : null };
}
