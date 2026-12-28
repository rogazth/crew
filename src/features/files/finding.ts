import { closeSearchPanel, findNext, findPrevious, openSearchPanel, replaceAll, replaceNext, SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { create } from "zustand";
import type { Doc } from "./doc";

/** What is open over a file: the words that are looked for, and what takes their place, or the line to go to. `asked`: which time, so its field is selected again. */
export type Bar = { is: "line"; asked: number } | { is: "find"; asked: number; query: string; with: string | null; found: { at: number; count: number } | null };

export const useBars = create<Record<string, Bar>>()(() => ({}));
const set = (key: string, bar: Bar) => useBars.setState({ [key]: bar });

/** Past this many they are not counted: nobody goes through them. */
const COUNTED = 9999;

const queryOf = ({ query, with: put }: Bar & { is: "find" }) => new SearchQuery({ search: query, replace: put ?? "", literal: true });

/** Which one is selected, of how many. */
function count(view: EditorView, query: SearchQuery) {
  if (!query.valid) return null;
  const { from, to } = view.state.selection.main;
  let [at, total] = [0, 0];
  const cursor = query.getCursor(view.state);
  for (let next = cursor.next(); !next.done && total < COUNTED; next = cursor.next()) {
    total += 1;
    if (next.value.from === from && next.value.to === to) at = total;
  }
  return { at, count: total };
}

function look(doc: Doc, bar: Bar & { is: "find" }, go: boolean) {
  const { view, cells } = doc;
  if (cells) return set(doc.key, { ...bar, found: cells.find(bar.query, go) });
  if (!view) return set(doc.key, bar);
  const query = queryOf(bar);
  openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(query) });
  if (go && query.valid) {
    // From where the person is, and from the start when there is none after.
    const from = view.state.selection.main.from;
    const after = query.getCursor(view.state, from).next();
    const hit = after.done ? query.getCursor(view.state).next() : after;
    if (!hit.done) view.dispatch({ selection: { anchor: hit.value.from, head: hit.value.to }, effects: EditorView.scrollIntoView(hit.value.from, { y: "center" }) });
  }
  set(doc.key, { ...bar, found: count(view, query) });
}

const barOf = (doc: Doc) => useBars.getState()[doc.key];

export function openFind(doc: Doc, replace = false) {
  const held = barOf(doc);
  const now = held?.is === "find" ? held : null;
  const picked = doc.cells?.picked() ?? doc.view?.state.sliceDoc(doc.view.state.selection.main.from, doc.view.state.selection.main.to) ?? "";
  const query = picked && !/[\r\n]/.test(picked) ? picked : (now?.query ?? "");
  look(doc, { is: "find", asked: (held?.asked ?? 0) + 1, query, with: replace ? (now?.with ?? "") : (now?.with ?? null), found: null }, false);
}

export function findWords(doc: Doc, query: string) {
  const bar = barOf(doc);
  if (bar?.is === "find") look(doc, { ...bar, query }, true);
}

export function putWords(doc: Doc, words: string) {
  const bar = barOf(doc);
  if (bar?.is === "find") look(doc, { ...bar, with: words }, false);
}

export function step(doc: Doc, by: 1 | -1) {
  doc.cells?.step(by);
  if (doc.view) (by > 0 ? findNext : findPrevious)(doc.view);
  recount(doc);
}

export function replace(doc: Doc, all: boolean) {
  const bar = barOf(doc);
  if (bar?.is === "find") doc.cells?.replace(bar.with ?? "", all);
  if (doc.view) (all ? replaceAll : replaceNext)(doc.view);
  recount(doc);
}

/** Its words are others, or another match is selected. */
export function recount(doc: Doc) {
  const bar = barOf(doc);
  if (bar?.is === "find" && doc.cells) look(doc, bar, false);
  else if (bar?.is === "find" && doc.view) set(doc.key, { ...bar, found: count(doc.view, queryOf(bar)) });
}

export const openLine = (doc: Doc) => set(doc.key, { is: "line", asked: (barOf(doc)?.asked ?? 0) + 1 });

export function closeBar(doc: Doc) {
  useBars.setState(({ [doc.key]: _, ...rest }) => rest, true);
  doc.cells?.leave();
  doc.cells?.focus();
  if (!doc.view) return;
  closeSearchPanel(doc.view);
  doc.view.focus();
}
