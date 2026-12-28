import { EditorState, findClusterBreak, RangeSet, StateEffect, StateField, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { layoutOf, openingOf, type DrawnItem, type Layout } from "../../../../lib/lists";
import { cutOf, marksIn, type Marked } from "../../../../lib/marks";
import { inkStyle, staysOnItsLines } from "../../../../kit/siteInk";
import { onSiteIcons, siteInk, siteOf, wantIcon, type SiteInk } from "../../../../lib/siteIcons";

/** Where the lists and the code of the text are. Letters that do not change what a line opens with leave it as it was. */
export const layout = StateField.define<Layout>({
  create: ({ doc }) => layoutOf(doc.toJSON()),
  update(held, { docChanged, startState, newDoc, changes }) {
    if (!docChanged) return held;
    const { doc } = startState;
    let same = doc.lines === newDoc.lines;
    if (same)
      changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        const [before, after] = [doc.lineAt(fromA), newDoc.lineAt(fromB)];
        if (toA > before.to || toB > after.to || openingOf(before.text) !== openingOf(after.text)) same = false;
      });
    return same ? held : layoutOf(newDoc.toJSON());
  },
});

export const itemAt = (state: EditorState, at: number): DrawnItem | undefined => state.field(layout).items.get(state.doc.lineAt(at).number - 1);

/** Whether a place is in a block of code: past the line that opens it, up to the one that closes it. */
export function inCode(state: EditorState, at: number): boolean {
  const line = state.doc.lineAt(at).number - 1;
  return state.field(layout).fences.some(({ first, last }) => line > first && line < last) || opensCode(state, at);
}
/** At the end of the line that opens it, it goes on in the next. */
const opensCode = (state: EditorState, at: number) => {
  const line = state.doc.lineAt(at);
  return at === line.to && state.field(layout).fences.some(({ first }) => first === line.number - 1);
};

/** The marks of the line a place is on, where they are in the text. In code there are none. */
export function marksAround(state: EditorState, at: number): Marked[] {
  const line = state.doc.lineAt(at);
  if (state.field(layout).fences.some(({ first, last }) => line.number - 1 >= first && line.number - 1 <= last)) return [];
  return marksIn(line.text).map((mark) => ({ ...mark, from: mark.from + line.from, to: mark.to + line.from, start: mark.start + line.from, end: mark.end + line.from }));
}
export const linkAt = (state: EditorState, at: number): Marked | undefined => marksAround(state, at).find(({ url, from, to }) => url !== undefined && from <= at && at <= to);

class MarkWidget extends WidgetType {
  constructor(private readonly item: DrawnItem) {
    super();
  }
  override eq({ item }: MarkWidget) {
    return item.label === this.item.label && item.box === this.item.box;
  }
  toDOM() {
    const mark = document.createElement("span");
    mark.className = "li-mark";
    if (this.item.box) {
      mark.dataset.box = this.item.box;
      mark.role = "checkbox";
      mark.ariaChecked = String(this.item.box === "done");
      mark.ariaLabel = "Done";
    } else if (this.item.label) mark.textContent = this.item.label;
    else mark.dataset.bullet = "";
    return mark;
  }
  override ignoreEvent() {
    return false;
  }
}

class CutWidget extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const cut = document.createElement("span");
    cut.textContent = "…";
    return cut;
  }
}
const CUT = Decoration.replace({ widget: new CutWidget() });

const inks = new WeakMap<SiteInk, Decoration>();
/** On the first letters of a link, so its icon is on their line. */
function inked(ink: SiteInk): Decoration {
  const made = inks.get(ink) ?? Decoration.mark({ attributes: { "data-site": "", style: Object.entries(inkStyle(ink)).map(([name, value]) => `${name}:${value}`).join(";") } });
  inks.set(ink, made);
  return made;
}

const HIDDEN = Decoration.replace({});
const QUIET = Decoration.mark({ class: "write-quiet" });
const LOOKS = {
  strong: Decoration.mark({ tagName: "strong" }),
  em: Decoration.mark({ tagName: "em" }),
  code: Decoration.mark({ class: "write-code", attributes: { spellcheck: "false" } }),
  link: Decoration.mark({ class: "write-link", attributes: { spellcheck: "false" } }),
};

type Drawing = { shown: Range<Decoration>[]; whole: Range<Decoration>[]; urls: string[]; sites: Set<string>; held: ReadonlySet<string> };

function drawMark({ kind, from, to, start, end, url }: Marked, doc: Text, { shown, whole, urls, sites, held }: Drawing) {
  if (url === undefined) {
    shown.push(LOOKS[kind as "strong" | "em" | "code"].range(from, to), QUIET.range(from, start), QUIET.range(end, to));
    return;
  }
  urls.push(url);
  const site = siteOf(url);
  const ink = site && !held.has(site) ? siteInk(url) : null;
  const cut = kind === "address" ? cutOf(url) : null;
  shown.push(LOOKS.link.range(start, end));
  if (ink) shown.push(inked(ink).range(start, cut ? from + cut.from : end));
  if (ink && site) sites.add(site);
  if (kind === "address") {
    if (!cut) return;
    const hidden = CUT.range(from + cut.from, from + cut.to);
    shown.push(hidden);
    whole.push(hidden);
    return;
  }
  shown.push(HIDDEN.range(from, start), HIDDEN.range(end, to));
  // What is not seen goes with the letter beside it, so no key does nothing.
  const words = doc.sliceString(start, end);
  const [first, last] = [start + findClusterBreak(words, 0, true), start + findClusterBreak(words, words.length, false)];
  if (first >= end) whole.push(HIDDEN.range(from, to));
  else whole.push(HIDDEN.range(from, first), HIDDEN.range(last, to));
}

/** `urls`: of its links. `sites`: of those, the ones whose icon is drawn. */
function draw({ state, visibleRanges }: EditorView, held: ReadonlySet<string>): { shown: DecorationSet; whole: DecorationSet; urls: readonly string[]; sites: ReadonlySet<string> } {
  const { doc } = state;
  const { items, fences } = state.field(layout);
  const drawing: Drawing = { shown: [], whole: [], urls: [], sites: new Set(), held };
  const { shown, whole } = drawing;
  let done = -1;
  for (const { from, to } of visibleRanges)
    for (let at = from; at <= to; ) {
      const line = doc.lineAt(at);
      at = line.to + 1;
      if (line.from <= done) continue;
      done = line.from;
      const number = line.number - 1;
      const fence = fences.find(({ first, last }) => number >= first && number <= last);
      if (fence) {
        const edge = number === fence.first ? "first" : number === fence.last ? "last" : number === doc.lines - 1 ? "end" : undefined;
        shown.push(Decoration.line({ class: "write-fence", attributes: { spellcheck: "false", ...(edge && { "data-edge": edge }) } }).range(line.from));
        continue;
      }
      const item = items.get(number);
      if (item) {
        const mark = Decoration.replace({ widget: new MarkWidget(item) }).range(line.from, line.from + item.opens);
        shown.push(Decoration.line({ class: "li", attributes: { style: `--depth: ${item.depth}; --digits: ${item.digits}`, ...(item.box === "done" && { "data-done": "" }) } }).range(line.from), mark);
        whole.push(mark);
      }
      for (const mark of marksAround(state, line.from)) drawMark(mark, doc, drawing);
    }
  return { shown: Decoration.set(shown, true), whole: Decoration.set(whole, true), urls: drawing.urls, sites: drawing.sites };
}

/** An address is asked for once it is written, and not at each letter of it. */
const WRITTEN_MS = 600;
const redraw = StateEffect.define<null>();

class Drawn implements PluginValue {
  all: ReturnType<typeof draw>;
  /** Sites whose icon came as their link was here already and would have sent a word to another line: it stays as it is. */
  private readonly held = new Set<string>();
  private asking: ReturnType<typeof setTimeout> | undefined;
  private readonly unheard: () => void;

  constructor(private readonly view: EditorView) {
    this.all = draw(view, this.held);
    this.ask();
    this.unheard = onSiteIcons(() => this.came());
  }
  update({ docChanged, viewportChanged, view, transactions }: ViewUpdate) {
    if (docChanged || viewportChanged) this.ask();
    if (docChanged || viewportChanged || transactions.some(({ effects }) => effects.some((one) => one.is(redraw)))) this.all = draw(view, this.held);
  }
  destroy() {
    clearTimeout(this.asking);
    this.unheard();
  }
  private ask() {
    clearTimeout(this.asking);
    this.asking = setTimeout(() => this.all.urls.forEach(wantIcon), WRITTEN_MS);
  }
  private came() {
    const { view, held } = this;
    const fresh = this.all.urls.flatMap((url) => {
      const site = siteInk(url) && siteOf(url);
      return site && !held.has(site) && !this.all.sites.has(site) ? [site] : [];
    });
    // Letters that are being put together are not touched: it comes with the next one.
    if (fresh.length === 0 || view.composing) return;
    const put = () => view.dispatch({ effects: redraw.of(null) });
    if (staysOnItsLines(view.contentDOM, put)) return;
    for (const site of fresh) held.add(site);
    put();
  }
}
const drawn = ViewPlugin.fromClass(Drawn, {
  decorations: ({ all }) => all.shown,
  provide: (of) => EditorView.atomicRanges.of((view) => view.plugin(of)?.all.whole ?? RangeSet.empty),
});

/** The caret is never before an item's mark, where a letter would be no part of the list: from its first letter, back is the line before. */
const pastMarks = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || tr.selection.ranges.length > 1) return tr;
  const { anchor, head } = tr.selection.main;
  const { doc } = tr.startState;
  const line = doc.lineAt(head);
  const item = tr.startState.field(layout).items.get(line.number - 1);
  if (!item || head >= line.from + item.opens || (head === 0 && anchor === doc.length)) return tr;
  const first = line.from + item.opens;
  const back = tr.startState.selection.main.head === first && !tr.isUserEvent("select.pointer") && line.from > 0;
  const to = back ? line.from - 1 : first;
  return [tr, { selection: { anchor: anchor === head ? to : anchor, head: to } }];
});

/** What the words are drawn as. The text under it is what is sent. */
export const looks: Extension = [layout, drawn, pastMarks];
