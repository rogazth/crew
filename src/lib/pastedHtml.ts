/** Its lists and its links are kept, as Markdown; its look is not. */
const KEEPS = "li, a[href]";
const BLOCKS = new Set(["P", "DIV", "UL", "OL", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "TR", "DL", "DT", "DD", "FIGURE", "HR"]);
const NOTHING = "script, style, template, noscript, svg, head, button, [aria-hidden=true]";

type List = { ordered: boolean; next: number } | null;

/** What was copied from a page or a document, when it has something that its plain words would lose. Null: they say it all. */
export function markdownOfHtml(html: string): string | null {
  if (!/<(?:li|a)[\s>]/i.test(html)) return null;
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // A sheet's cells are said better by its plain words.
  if (!body.querySelector(KEEPS) || body.querySelector("table")) return null;
  for (const nothing of body.querySelectorAll(NOTHING)) nothing.remove();
  let said = "";
  /** What each line starts with, by the lists it is in. */
  let indent = "";
  let fresh = true;
  const line = () => {
    if (!fresh) said += "\n";
    fresh = true;
  };
  const say = (words: string) => {
    const text = fresh ? words.trimStart() : words;
    if (!text) return;
    if (fresh) said += indent;
    said += text;
    fresh = false;
  };
  const read = (node: Node, list: List, pre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) return pre ? sayLines(node.textContent!) : say(node.textContent!.replace(/[\s\u00a0]+/g, " "));
    if (!(node instanceof HTMLElement)) return;
    const { tagName } = node;
    if (tagName === "BR") return line();
    if (tagName === "A") return say(linkOf(node as HTMLAnchorElement));
    const block = BLOCKS.has(tagName);
    if (block) line();
    if (tagName === "LI") return item(node, list, pre);
    const inside: List = tagName === "OL" ? { ordered: true, next: (node as HTMLOListElement).start } : tagName === "UL" ? { ordered: false, next: 1 } : list;
    for (const child of node.childNodes) read(child, inside, pre || tagName === "PRE");
    if (!block) return;
    line();
    // Paragraphs are apart, and so is a list from what comes after it; the items of one are not.
    if (/^(?:P|H\d|PRE|BLOCKQUOTE|[UO]L)$/.test(tagName) && !node.closest("li") && !said.endsWith("\n\n")) said += "\n";
  };
  const sayLines = (words: string) => {
    for (const [at, one] of words.split("\n").entries()) {
      if (at > 0) line();
      if (one) said += (fresh ? indent : "") + one;
      fresh &&= !one;
    }
  };
  const item = (node: HTMLElement, list: List, pre: boolean) => {
    const box = node.querySelector<HTMLInputElement>(":scope > input[type=checkbox], :scope > label > input[type=checkbox], :scope > p > input[type=checkbox]");
    const mark = `${list?.ordered ? `${list.next++}.` : "-"} ${box ? `[${box.checked ? "x" : " "}] ` : ""}`;
    const around = indent;
    said += around + mark;
    // The first of its words goes after the mark, and what is in it, under them.
    indent = "";
    fresh = true;
    const start = said.length;
    const under = around + " ".repeat(mark.indexOf(" ") + 1);
    for (const child of node.childNodes) {
      if (said.length > start) indent = under;
      if (child instanceof HTMLElement && /^[UO]L$/.test(child.tagName)) indent = under;
      read(child, null, pre);
    }
    // An item with no words of its own, only a list.
    fresh = false;
    line();
    indent = around;
  };
  read(body, null, false);
  return said.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function linkOf(link: HTMLAnchorElement): string {
  const words = link.textContent!.replace(/[\s\u00a0]+/g, " ");
  const url = link.getAttribute("href")!;
  if (!/^(?:https?:\/\/|mailto:)/i.test(url)) return words;
  return linkTo(words, url);
}

/** Words that go to an address, as they are written. */
export function linkTo(words: string, url: string): string {
  const [, before, said, after] = /^(\s*)(.*?)(\s*)$/s.exec(words)!;
  const safe = url.replace(/[()<>\s]/g, encodeURIComponent).replaceAll("(", "%28").replaceAll(")", "%29");
  if (!said) return words;
  const same = said === url || said === url.replace(/\/$/, "") || said === url.replace(/^mailto:/i, "");
  return `${before}${same ? said : `[${said.replaceAll("[", "(").replaceAll("]", ")").replaceAll("\n", " ")}](${safe})`}${after}`;
}

/** The marks a document or a PDF draws its lists with, as Markdown's. */
export const plainLists = (text: string): string => text.replace(/^([ \t]*)(?:[•◦▪‣●○]|·(?=\t| {2,}))[ \t\u00a0]+/gm, "$1- ");
