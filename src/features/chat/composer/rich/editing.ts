import { history, insertNewline, insertNewlineKeepIndent, redo, standardKeymap, undo } from "@codemirror/commands";
import { Annotation, EditorState, Transaction, type ChangeSpec, type Extension, type Text } from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";
import { continueList, indentList, listStart, removeListMarker, renumber, type TextEdit } from "../../../../lib/lists";
import { cutOf } from "../../../../lib/marks";
import { inCode, itemAt, layout, linkAt, marksAround } from "./looks";

/** Words that came from elsewhere: another window, a message that is written again. */
export const outside = Annotation.define<true>();

/** Does an edit of the lists' (lib/lists.ts), as one step to undo. */
function apply(view: EditorView, edit: TextEdit | null): boolean {
  if (!edit) return false;
  view.dispatch({ changes: { from: edit.start, to: edit.end, insert: edit.insert }, selection: { anchor: edit.selStart, head: edit.selEnd }, scrollIntoView: true, userEvent: "input" });
  return true;
}
const chosen = (view: EditorView): [string, number, number] => {
  const { from, to } = view.state.selection.main;
  return [view.state.doc.toString(), from, to];
};

/** A new line: another item in a list, or out of it from an empty one. */
const newLine: Command = (view) => {
  const { state } = view;
  const { from } = state.selection.main;
  if (itemAt(state, from) && apply(view, continueList(...chosen(view)))) return true;
  return inCode(state, from) ? insertNewlineKeepIndent(view) : insertNewline(view);
};

/** A new line that the page put in by itself, as some keyboards of a phone do with no key to hear: in a list it is a new item too. At the end of the
 *  words the browser may put in two, so that the empty one is seen. */
const typedLine = EditorView.inputHandler.of((view, from, to, text) => (text === "\n" || text === "\n\n") && apply(view, continueList(view.state.doc.toString(), from, to)));

/** In a list Tab nests, and in code it is room. Anywhere else it leaves the field, and so it does after Escape. */
const nest =
  (by: 1 | -1): Command =>
  (view) => {
    const { state } = view;
    const { from, to } = state.selection.main;
    if (itemAt(state, from) || itemAt(state, to)) {
      apply(view, indentList(...chosen(view), by));
      return true;
    }
    if (!inCode(state, from)) return false;
    if (by === 1) view.dispatch(state.replaceSelection("  "), { userEvent: "input" });
    return true;
  };

/** One key back at the start of an item takes its mark out; and where a long address is cut, one letter, and not all that is not seen. */
const back: Command = (view) => {
  const { state } = view;
  const { head, empty } = state.selection.main;
  if (!empty) return false;
  if (itemAt(state, head) && apply(view, removeListMarker(...chosen(view)))) return true;
  const link = linkAt(state, head);
  const cut = link?.kind === "address" && cutOf(link.url!);
  if (!cut || link.from + cut.to !== head) return false;
  view.dispatch({ changes: { from: head - 1, to: head }, scrollIntoView: true, userEvent: "delete.backward" });
  return true;
};

/** What a link is made of is not seen, so no key leaves half of it: only its words are taken out, or all of it with the last of them. */
const wholeLinks = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(outside) || !(tr.isUserEvent("delete") || tr.isUserEvent("input"))) return tr;
  let only: { from: number; to: number; insert: Text } | null = null;
  let several = false;
  tr.changes.iterChanges((from, to, _at, _end, insert) => {
    several ||= only !== null;
    only = { from, to, insert };
  });
  const change = only as { from: number; to: number; insert: Text } | null;
  if (!change || several || change.from === change.to) return tr;
  let { from, to } = change;
  const { startState } = tr;
  for (const link of [linkAt(startState, from), linkAt(startState, to)]) {
    if (link?.kind !== "link" || (from <= link.from && to >= link.to)) continue;
    if (from <= link.start && to >= link.end) [from, to] = [Math.min(from, link.from), Math.max(to, link.to)];
    else if (from < link.start && from >= link.from) from = link.start;
    else if (to > link.end && to <= link.to) to = link.end;
  }
  if (from === change.from && to === change.to) return tr;
  const { head } = startState.selection.main;
  const caret = head > to ? head - (to - from) + change.insert.length : from + change.insert.length;
  return { changes: { from, to, insert: change.insert }, selection: { anchor: caret }, scrollIntoView: true, ...(tr.annotation(Transaction.userEvent) && { userEvent: tr.annotation(Transaction.userEvent)! }) };
});

/** Whether a place is in what an item opens with, where an edit changes the list and not its words. */
const inMark = (doc: Text, at: number): boolean => {
  const line = doc.lineAt(at);
  const opens = /^[ \t]*(?:[-*]|\d{1,3}[.)])? */.exec(line.text)![0].length;
  return opens > 0 && at - line.from < opens;
};

/**
 * Numbered lists keep count: an edit that changes one also numbers the items around it again, as part of the same edit, so one undo takes both.
 * Writing in an item's words numbers nothing, and neither does a paste, which goes in as it was copied.
 */
const counting = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(outside) || ["input.paste", "input.drop", "move", "input.type.compose", "undo", "redo"].some((event) => tr.isUserEvent(event))) return tr;
  const { doc } = tr.startState;
  const { newDoc } = tr;
  const at: number[] = [];
  let was = -1;
  tr.changes.iterChanges((fromA, toA, fromB, toB, put) => {
    if (put.lines === 1 && doc.lineAt(fromA).to >= toA && !inMark(doc, fromA) && !inMark(newDoc, fromB)) return;
    at.push(fromB, toB);
    if (was < 0) was = fromA;
  });
  if (at.length === 0 || !/^[ \t]*\d/m.test(newDoc.sliceString(Math.max(0, at[0]! - 2000), at.at(-1)! + 2000))) return tr;
  const changes = renumber(newDoc.toString(), at, listStart(doc.toString(), was));
  return changes.length > 0 ? [tr, { changes, sequential: true }] : tr;
});

/** After Escape the next Tab leaves the field, also from a list. */
const letTabOut: Command = (view) => {
  view.setTabFocusMode(2000);
  return false;
};

const SIGNS = { strong: "**", em: "_", code: "`" } as const;
const WORD = /[\p{L}\p{N}\p{M}]/u;

/** Puts a mark around the words that are chosen, whole, or takes it out. */
const mark =
  (kind: keyof typeof SIGNS, onlyChosen = false): Command =>
  (view) => {
    const { state } = view;
    const { doc } = state;
    const { from, to, empty } = state.selection.main;
    if (empty && onlyChosen) return false;
    const sign = SIGNS[kind];
    if (doc.lineAt(from).to < to) return severalLines(view, kind);
    const held = marksAround(state, from).find((one) => one.kind === kind && one.from <= from && one.to >= to);
    if (held) {
      const size = held.start - held.from;
      const anchor = Math.max(held.from, Math.min(from, held.end) - size);
      view.dispatch({
        changes: [{ from: held.from, to: held.start }, { from: held.end, to: held.to }],
        selection: { anchor, head: Math.max(anchor, Math.min(to, held.end) - size) },
        userEvent: "input",
      });
      return true;
    }
    if (inCode(state, from)) return true;
    const line = doc.lineAt(from);
    let [start, end] = [from, to];
    if (!empty) {
      while (start < end && /\s/.test(doc.sliceString(start, start + 1))) start += 1;
      while (end > start && /\s/.test(doc.sliceString(end - 1, end))) end -= 1;
      // Half a word can't be marked.
      if (kind !== "code") {
        while (start > line.from && WORD.test(doc.sliceString(start, start + 1)) && WORD.test(doc.sliceString(start - 1, start))) start -= 1;
        while (end < line.to && WORD.test(doc.sliceString(end - 1, end)) && WORD.test(doc.sliceString(end, end + 1))) end += 1;
      }
      if (start === end || (kind === "code" && doc.sliceString(start, end).includes("`"))) return true;
    }
    view.dispatch({
      changes: [{ from: start, insert: sign }, { from: end, insert: sign }],
      selection: { anchor: start + sign.length, head: end + sign.length },
      userEvent: "input",
    });
    return true;
  };

/** Over several lines, each is marked by itself; as code, they are a block. */
function severalLines(view: EditorView, kind: keyof typeof SIGNS): boolean {
  const { state } = view;
  const { doc, selection } = state;
  const [first, last] = [doc.lineAt(selection.main.from), doc.lineAt(selection.main.to)];
  const changes: ChangeSpec[] = [];
  if (kind === "code") changes.push({ from: first.from, insert: "```\n" }, { from: last.to, insert: "\n```" });
  else
    for (let number = first.number; number <= last.number; number += 1) {
      const line = doc.line(number);
      const start = line.from + (state.field(layout).items.get(number - 1)?.opens ?? 0);
      const words = doc.sliceString(start, line.to).trimEnd();
      if (words.trim() && !words.includes(SIGNS[kind])) changes.push({ from: start, insert: SIGNS[kind] }, { from: start + words.length, insert: SIGNS[kind] });
    }
  view.dispatch({ changes, userEvent: "input" });
  return true;
}

export const writes: Extension = [
  history(),
  wholeLinks,
  counting,
  typedLine,
  keymap.of([
    // A phone has no other Enter, and on a desktop the plain one sends before it gets here.
    { key: "Enter", run: newLine, shift: newLine },
    { key: "Tab", run: nest(1), shift: nest(-1) },
    { key: "Backspace", run: back },
    { key: "Escape", run: letTabOut },
    // With nothing chosen these keys are the sidebar's (shell/shortcuts.ts).
    { key: "Mod-b", run: mark("strong", true), stopPropagation: true },
    { key: "Mod-i", run: mark("em"), preventDefault: true },
    { key: "Mod-e", run: mark("code"), preventDefault: true },
    { key: "Mod-z", run: undo, shift: redo, preventDefault: true },
    { key: "Mod-y", run: redo, preventDefault: true },
    ...standardKeymap,
  ]),
];
