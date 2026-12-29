import type { Finder } from "../../../lib/chatFind";

/** The names find.css paints. They are the document's, and two chats can be on screen: each puts its own ranges in, and takes only those out. */
const NAMES = ["chat-find", "chat-find-at"] as const;

export type Marks = { put: (all: readonly Range[], now: readonly Range[]) => void; clear: () => void };

/** Paints words over the text, without touching the page: React and a turn that is being written own that. */
export function marks(): Marks {
  const mine: [StaticRange[], StaticRange[]] = [[], []];
  const lay = (at: 0 | 1, ranges: readonly Range[]) => {
    let paint = CSS.highlights.get(NAMES[at]);
    if (!paint) CSS.highlights.set(NAMES[at], (paint = Object.assign(new Highlight(), { priority: at })));
    // The same ones stay: nothing is painted again.
    if (ranges.length === mine[at].length && ranges.every((range, index) => sameRange(range, mine[at][index]!))) return;
    for (const range of mine[at]) paint.delete(range);
    // Static: what is written after does not have to keep them up to date.
    mine[at] = ranges.map((range) => new StaticRange(range));
    for (const range of mine[at]) paint.add(range);
  };
  const put: Marks["put"] = (all, now) => {
    lay(0, all);
    lay(1, now);
  };
  return { put, clear: () => put([], []) };
}

const sameRange = (a: AbstractRange, b: AbstractRange) =>
  a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endContainer === b.endContainer && a.endOffset === b.endOffset;

/** Where a message has its own words: not the hour, a file's name or what a call printed. */
const WORDS = ".talk-fill, .talk-text > .md, .talk-thought, .talk-note, .chat-line > .truncate, .step-title, .step-detail";
const isShut = (node: Node) => node instanceof Element && node.matches("button, svg, input, [aria-hidden=true], [data-unsaid]");

/** The words found in what a message shows. `folded`: only those in the line it is folded into, where they may be cut. */
export function rangesIn(message: Element, find: Finder, folded = false): Range[] {
  return [...message.querySelectorAll(WORDS)].flatMap((words) => {
    if (Boolean(words.closest("[aria-expanded]")) !== folded || words.parentElement!.closest(WORDS)) return [];
    const nodes: { node: Text; from: number }[] = [];
    let text = "";
    let code: Element | null = null;
    const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => (isShut(node) ? NodeFilter.FILTER_REJECT : node instanceof Text ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      // Two of them are two words, as they are for the index: what parts them was a mark of Markdown's. But the colours of a block of
      // code (kit/Markdown.tsx) cut one text into many.
      const inside = node.parentElement!.closest("pre");
      if (text && !(inside && inside === code)) text += "\n";
      code = inside;
      nodes.push({ node, from: text.length });
      text += node.data;
    }
    let at = 0;
    return find(text).map(([from, to]) => {
      while (nodes[at + 1] && nodes[at + 1]!.from <= from) at += 1;
      let end = at;
      while (nodes[end + 1] && nodes[end + 1]!.from < to) end += 1;
      const range = document.createRange();
      range.setStart(nodes[at]!.node, from - nodes[at]!.from);
      range.setEnd(nodes[end]!.node, to - nodes[end]!.from);
      return range;
    });
  });
}
