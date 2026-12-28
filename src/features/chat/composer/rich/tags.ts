import { invertedEffects } from "@codemirror/commands";
import { EditorState, Facet, RangeSet, StateEffect, StateField, type Extension, type Range, type Text, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { filesIn, runsIn, whoIn, type Mention } from "../../../../lib/composing";
import type { CommandEntry } from "../../../../lib/protocol";

/** Someone, a file, a command or a skill, named in the words. */
export type Tagged = { kind: "who"; id: string; name: string } | { kind: "file"; path: string } | { kind: "command" | "skill"; name: string };

/** What can be named now. It is read each time: it changes with no word of it here, and then `renamed` is said. */
export type Names = { who: () => readonly { id: string; name: string }[]; entries: () => readonly CommandEntry[]; files: () => ReadonlySet<string> };
export const names = Facet.define<Names, Names>({ combine: ([given]) => given ?? { who: () => [], entries: () => [], files: () => new Set() } });
export const renamed = StateEffect.define<null>();

/** Words that are one thing, and stay so wherever the caret is. `id`: someone's; the rest is what it was when it was written. */
export type Tag = { at: number; text: string; id?: string };
const endOf = ({ at, text }: Tag) => at + text.length;
export const mentionTag = ({ id, name, at }: Mention): Tag => ({ at, text: `@${name}`, id });
export const mentionsOf = (state: EditorState): readonly Mention[] => state.field(tags).flatMap(({ at, text, id }) => (id === undefined ? [] : { id, name: text.slice(1), at }));

export const putTag = StateEffect.define<Tag>({ map: (tag, changes) => ({ ...tag, at: changes.mapPos(tag.at, 1) }) });
/** All of them, for words that came from elsewhere. */
export const setTags = StateEffect.define<readonly Tag[]>();

export const tags = StateField.define<readonly Tag[]>({
  create: () => [],
  update(held, tr) {
    let next = held;
    if (tr.docChanged && held.length > 0)
      next = held.flatMap((tag) => {
        const at = tr.changes.mapPos(tag.at, 1);
        return tr.changes.mapPos(endOf(tag), -1) - at === tag.text.length && tr.newDoc.sliceString(at, at + tag.text.length) === tag.text ? { ...tag, at } : [];
      });
    for (const effect of tr.effects) {
      if (effect.is(setTags)) next = effect.value;
      if (effect.is(putTag)) next = [...next.filter((tag) => endOf(tag) <= effect.value.at || tag.at >= endOf(effect.value)), effect.value];
    }
    return next;
  },
});

/** The tags a change takes out, by where they were. */
function lostIn(tr: Transaction): Tag[] {
  if (!tr.docChanged) return [];
  return tr.startState.field(tags).filter((tag) => tr.changes.touchesRange(tag.at, endOf(tag)) && tr.changes.mapPos(endOf(tag), -1) - tr.changes.mapPos(tag.at, 1) !== tag.text.length);
}

type Run = { from: number; to: number; tagged: Tagged };

type Read = { doc: Text; held: readonly Tag[]; given: Names };
const readOf = (state: EditorState): Read => ({ doc: state.doc, held: state.field(tags), given: state.facet(names) });

/** What is named between two places, each at the start or the end of a line. */
function runsBetween({ doc, held, given }: Read, from: number, to: number): Run[] {
  const text = doc.sliceString(from, to);
  const runs: Run[] = [];
  const add = (start: number, end: number, tagged: Tagged) => {
    const run = { from: from + start, to: from + end, tagged };
    if (!runs.some((one) => one.from < run.to && run.from < one.to)) runs.push(run);
  };
  if (text.includes("@")) {
    const here = held.filter(({ at }) => at >= from && at < to);
    const picked = here.flatMap(({ at, text, id }) => (id === undefined ? [] : { id, name: text.slice(1), at: at - from }));
    for (const { from: start, to: end, id, name } of whoIn(text, given.who(), picked)) add(start, end, { kind: "who", id, name });
    const known = given.files();
    for (const { from: start, to: end, path } of filesIn(text)) if (known.has(path) || here.some((tag) => tag.at === start + from && tag.text === `@${path}`)) add(start, end, { kind: "file", path });
  }
  if (text.includes("/")) {
    // Past the first screen, something came before it.
    const first = from === 0 || !doc.sliceString(0, Math.min(from, 1000)).trim();
    for (const { from: start, to: end, entry } of runsIn(text, given.entries())) if (entry.kind === "skill" || first) add(start, end, { kind: entry.kind === "skill" ? "skill" : "command", name: text.slice(start + 1, end) });
  }
  return runs;
}

/** A name that was typed whole is a tag once the person goes on after it; words that are moved take theirs with them. */
const settle = EditorState.transactionExtender.of((tr) => {
  if (tr.isUserEvent("move.drop")) {
    const lost = lostIn(tr);
    const effects: StateEffect<Tag>[] = [];
    tr.changes.iterChanges((_from, _to, at, _end, put) => {
      const words = put.toString();
      const start = words ? lost.find((tag) => words.includes(tag.text)) : undefined;
      if (!start) return;
      tr.changes.iterChanges((from, to) => {
        if (tr.startState.sliceDoc(from, to) === words) for (const tag of lost) if (tag.at >= from && endOf(tag) <= to) effects.push(putTag.of({ ...tag, at: at + tag.at - from }));
      });
    });
    return effects.length > 0 ? { effects } : null;
  }
  if (!tr.isUserEvent("input.type") || tr.isUserEvent("input.type.compose") || !tr.docChanged) return null;
  const { head } = tr.newSelection.main;
  const line = tr.newDoc.lineAt(head);
  if (!/[@/]\S.*\s$/.test(line.text.slice(0, head - line.from))) return null;
  const held = tr.startState.field(tags).map((tag) => ({ ...tag, at: tr.changes.mapPos(tag.at, 1) }));
  const effects = runsBetween({ doc: tr.newDoc, held, given: tr.startState.facet(names) }, line.from, line.to)
    .filter(({ from, to }) => to < head && head - to < 3 && !held.some((tag) => tag.at === from))
    .map(({ from, to, tagged }) => putTag.of({ at: from, text: tr.newDoc.sliceString(from, to), ...(tagged.kind === "who" && { id: tagged.id }) }));
  return effects.length > 0 ? { effects } : null;
});

/** The places of the tags in the page, for whoever draws in them (Parts.tsx). */
export class Places {
  private held: ReadonlyMap<HTMLElement, { key: number; tagged: Tagged }> = new Map();
  private readonly heard = new Set<() => void>();
  private next = 0;
  readonly now = () => this.held;
  readonly hear = (change: () => void) => {
    this.heard.add(change);
    return () => this.heard.delete(change);
  };
  private set(held: Places["held"]) {
    this.held = held;
    for (const hear of this.heard) hear();
  }
  add(place: HTMLElement, tagged: Tagged) {
    this.set(new Map(this.held).set(place, { key: this.next++, tagged }));
  }
  drop(place: HTMLElement) {
    this.set(new Map([...this.held].filter(([one]) => one !== place)));
  }
}

class TagWidget extends WidgetType {
  constructor(
    private readonly tagged: Tagged,
    private readonly text: string,
    private readonly places: Places,
  ) {
    super();
  }
  override eq(other: TagWidget) {
    return other.text === this.text && JSON.stringify(other.tagged) === JSON.stringify(this.tagged);
  }
  toDOM() {
    const place = document.createElement("span");
    place.className = "write-tag";
    this.places.add(place, this.tagged);
    return place;
  }
  override destroy(place: HTMLElement) {
    this.places.drop(place);
  }
  override ignoreEvent() {
    return false;
  }
}

class Drawn implements PluginValue {
  decorations: DecorationSet = Decoration.none;
  constructor(
    private readonly view: EditorView,
    private readonly places: Places,
  ) {
    this.draw();
  }
  update({ docChanged, selectionSet, viewportChanged, focusChanged, transactions }: ViewUpdate) {
    if (docChanged || selectionSet || viewportChanged || focusChanged || transactions.some(({ effects }) => effects.some((effect) => effect.is(renamed) || effect.is(setTags) || effect.is(putTag)))) this.draw();
  }
  private draw() {
    const { state, hasFocus } = this.view;
    const { head } = state.selection.main;
    const held = state.field(tags);
    const ranges: Range<Decoration>[] = [];
    for (const { from, to } of this.view.visibleRanges)
      for (const run of runsBetween(readOf(state), state.doc.lineAt(from).from, state.doc.lineAt(to).to)) {
        const sure = held.some((tag) => tag.at === run.from && endOf(tag) === run.to);
        // One that is being typed may go on to be another.
        if (!sure && hasFocus && run.from <= head && head <= run.to) continue;
        ranges.push(Decoration.replace({ widget: new TagWidget(run.tagged, state.sliceDoc(run.from, run.to), this.places) }).range(run.from, run.to));
      }
    this.decorations = Decoration.set(ranges, true);
  }
}

/** Says of each tag whether it is among what is selected, which the browser does not paint over it. */
const choosing = EditorView.updateListener.of(({ view, selectionSet, docChanged }) => {
  if (!selectionSet && !docChanged) return;
  const { from, to } = view.state.selection.main;
  for (const place of view.contentDOM.querySelectorAll<HTMLElement>(".write-tag")) {
    const at = view.posAtDOM(place);
    place.toggleAttribute("data-on", from < to && at >= from && at < to);
  }
});

/** Pressed, one is selected. One that is already may be dragged. */
const press = (event: MouseEvent, view: EditorView): boolean => {
  const place = event.button === 0 && !event.shiftKey ? (event.target as Element).closest<HTMLElement>(".write-tag") : null;
  if (!place || place.hasAttribute("data-on")) return false;
  const from = view.posAtDOM(place);
  const line = view.state.doc.lineAt(from);
  const run = runsBetween(readOf(view.state), line.from, line.to).find((one) => one.from === from);
  if (!run) return false;
  view.focus();
  view.dispatch({ selection: { anchor: from, head: run.to }, userEvent: "select.pointer" });
  return true;
};

export function tagged(places: Places, given: Names): Extension {
  const plugin = ViewPlugin.define((view) => new Drawn(view, places), {
    decorations: ({ decorations }) => decorations,
    provide: (of) => EditorView.atomicRanges.of((view) => view.plugin(of)?.decorations ?? RangeSet.empty),
  });
  return [names.of(given), tags, invertedEffects.of((tr) => lostIn(tr).map((tag) => putTag.of(tag))), settle, plugin, choosing, EditorView.domEventHandlers({ mousedown: press })];
}
