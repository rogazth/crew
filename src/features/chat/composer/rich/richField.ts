import { isolateHistory } from "@codemirror/commands";
import { Compartment, EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import { dropCursor, EditorView, placeholder } from "@codemirror/view";
import { runsIn, type Asked } from "../../../../lib/composing";
import type { ProjectFile } from "../../../../lib/types";
import { namedIn } from "../../../../state/composer";
import { filesKey, readCommands, readProjectFiles, useCommands, useProjectFiles } from "../../../../state/composerCommands";
import { changeDraft, draftOf, useDrafts } from "../../../../state/drafts";
import { useSessions } from "../../../../state/sessions";
import { sayWriting } from "../../../../state/writingTo";
import { asker, type Chat } from "../asker";
import type { Field, Left } from "../field";
import { clipboard } from "./clipboard";
import { outside, writes } from "./editing";
import { extras, holdsExtras, setExtras } from "./extras";
import { Links } from "./links";
import { itemAt, looks } from "./looks";
import { mentionsOf, mentionTag, Places, putTag, renamed, setTags, tagged } from "./tags";
import "./rich.css";

export type RichField = Field & { places: Places; links: Links };

/** What makes one text of another: what is between what both start and end with. */
function between(before: string, after: string): { from: number; to: number; insert: string } {
  // Words put ahead of the ones that are there, whatever the two share.
  if (after.endsWith(before)) return { from: 0, to: 0, insert: after.slice(0, after.length - before.length) };
  const most = Math.min(before.length, after.length);
  let from = 0;
  while (from < most && before[from] === after[from]) from += 1;
  let end = 0;
  while (end < most - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

/** The text of the plain field, with each thing that was typed in it as a step that can be undone. */
function takeUp(start: EditorState, { steps, from, to }: Left): EditorState {
  let state = start;
  for (const { text, named, caret, at } of steps) {
    const before = state.doc.toString();
    const changes = between(before, text);
    state = state.update({
      ...(before !== text && { changes }),
      selection: { anchor: Math.min(caret, text.length) },
      effects: setTags.of(named.map(mentionTag)),
      annotations: [Transaction.time.of(at), Transaction.userEvent.of(changes.insert ? "input.type" : "delete.backward")],
    }).state;
  }
  return state.update({ selection: { anchor: from, head: to } }).state;
}

/** Ties a field that draws lists, links and tags to a chat's draft. Its text is the draft's, as it is sent. `hint`: what it says while it is empty. */
export function richField(place: HTMLElement, chat: Chat, onAsked: (asked: Asked | null) => void, hint: string, left?: Left): RichField {
  const ask = asker(chat, onAsked);
  const places = new Places();
  const links = new Links();
  const hinted = new Compartment();
  let files: ReadonlySet<string> = new Set();
  let listed: readonly ProjectFile[] | undefined;
  const filesNow = () => {
    const now = useProjectFiles.getState()[filesKey(chat.id)];
    if (now !== listed) files = new Set((listed = now)?.map(({ relative }) => relative));
    return files;
  };

  const look = ({ state, hasFocus }: EditorView) => {
    const { head, empty } = state.selection.main;
    if (!empty || !hasFocus) return ask.look(null);
    const line = state.doc.lineAt(head);
    ask.look({ line: line.text, from: line.from, caret: head - line.from });
  };
  /** What the draft is as this field last wrote or read it. */
  let known = "";
  const draft = draftOf(useDrafts.getState(), chat.id);
  const start = EditorState.create({
    doc: left ? (left.steps[0]?.text ?? "") : draft.text,
    extensions: [
      writes,
      holdsExtras(draft.extras),
      looks,
      tagged(places, { who: () => namedIn(chat.id), entries: () => useCommands.getState()[chat.id] ?? [], files: filesNow }),
      links.extension(),
      clipboard,
      // Files let go on it are the chat's (drops.ts), not words to read into the message.
      EditorView.domEventHandlers({ drop: (event) => Boolean(event.dataTransfer?.files.length) }),
      dropCursor(),
      EditorView.lineWrapping,
      hinted.of(placeholder(hint)),
      EditorView.contentAttributes.of({ "aria-label": "Message", "data-write": "", spellcheck: "true", autocorrect: "on", autocapitalize: "sentences", writingsuggestions: "true" }),
      EditorView.updateListener.of((update) => {
        const { view, state, docChanged, selectionSet, focusChanged, transactions } = update;
        const held = state.field(extras);
        if ((docChanged || held !== update.startState.field(extras)) && !transactions.some((one) => one.annotation(outside))) {
          known = state.doc.toString();
          const named = mentionsOf(state);
          changeDraft(chat.id, () => ({ text: known, named, extras: held }));
          sayWriting(chat.id, known);
        }
        if (docChanged || selectionSet || focusChanged) look(view);
        if (docChanged) wants();
      }),
    ],
  });
  // It is made out of the page: in it, each thing it sets on itself would have all of a chat that has just come styled once more.
  const view = new EditorView({
    state: left ? takeUp(start, left) : start.update({ selection: { anchor: draft.text.length }, effects: setTags.of(draft.named.map(mentionTag)) }).state,
  });
  view.dom.dataset.field = "";
  place.append(view.dom);
  // Whoever asks a field for its words, or for its caret, asks this one as any other.
  Object.defineProperties(view.contentDOM, {
    value: { get: () => view.state.doc.toString() },
    selectionStart: { get: () => view.state.selection.main.from },
    selectionEnd: { get: () => view.state.selection.main.to },
    selectionDirection: { get: () => (view.state.selection.main.head < view.state.selection.main.anchor ? "backward" : "forward") },
    setSelectionRange: { value: (from: number, to: number, way?: string) => view.dispatch({ selection: way === "backward" ? { anchor: to, head: from } : { anchor: from, head: to } }) },
    // The lines out of sight are as high as it guesses, so it is scrolled by a line and not by pixels.
    inSight: {
      get: () => view.scrollSnapshot(),
      set: (effects: ReturnType<EditorView["scrollSnapshot"]>) => {
        view.dispatch({ effects });
        // At once, and not as it is next drawn.
        view.coordsAtPos(0);
      },
    },
  });
  // Whoever gives it the keys (the viewer as it closes, a menu) means where the caret was, not the start of the words.
  let focusing = false;
  view.contentDOM.focus = (options) => {
    if (focusing) return HTMLElement.prototype.focus.call(view.contentDOM, options);
    focusing = true;
    view.focus();
    focusing = false;
  };
  known = view.state.doc.toString();

  const asked = { commands: false, files: false };
  /** Reads what may be named in the words that came, the first time there is something like it. */
  function wants() {
    if (!asked.commands && known.includes("/") && /(?<!\S)\/\w/.test(known)) {
      asked.commands = true;
      if (!useCommands.getState()[chat.id]) void readCommands(chat.id);
    }
    if (!asked.files && known.includes("@") && /(?<!\S)@[\w.-]*[./]\w/.test(known)) {
      asked.files = true;
      if (!useProjectFiles.getState()[filesKey(chat.id)]) void readProjectFiles(chat.id);
    }
  }
  wants();

  const read = () => {
    const { text, named, extras: held = [] } = draftOf(useDrafts.getState(), chat.id);
    const had = view.state.field(extras);
    // Read again from where it is kept, it is another list of the same.
    const same = held.length === had.length && held.every(({ id }, at) => id === had[at]!.id);
    if (text === known && same) return;
    const before = known;
    known = text;
    const undoable = view.state.doc.length > 0 || had.length > 0;
    const changes = view.state.changes(between(before, text));
    view.dispatch({
      changes,
      // One goes on from the end of what comes to an empty field, and stays where one was in words that others come ahead of.
      selection: undoable ? view.state.selection.map(changes, 1) : EditorSelection.single(text.length),
      effects: [setTags.of(named.map(mentionTag)), ...(same ? [] : [setExtras.of(held)])],
      annotations: [outside.of(true), Transaction.addToHistory.of(undoable)],
      scrollIntoView: true,
    });
  };
  let names: string | null = null;
  /** Who can be named is part of what is drawn only while someone is. */
  const heardNames = () => {
    if (!known.includes("@")) return void (names = null);
    const now = namedIn(chat.id).map(({ id, name }) => `${id} ${name}`).join("\n");
    if (now === names) return;
    names = now;
    view.dispatch({ effects: renamed.of(null) });
  };
  const stops = [
    useDrafts.subscribe(read),
    useSessions.subscribe((state, before) => state.rows !== before.rows && heardNames()),
    useCommands.subscribe((state, before) => state[chat.id] !== before[chat.id] && known.includes("/") && view.dispatch({ effects: renamed.of(null) })),
    useProjectFiles.subscribe((state) => state[filesKey(chat.id)] !== listed && known.includes("@") && view.dispatch({ effects: renamed.of(null) })),
  ];
  if (left) view.scrollDOM.scrollTop = left.scroll;
  read();

  const type = (words: string, from: number, to: number, effects: TransactionSpec["effects"] = []) => {
    view.focus();
    view.dispatch({ changes: { from, to, insert: words }, selection: { anchor: from + words.length }, effects, scrollIntoView: true, userEvent: "input.pick" });
  };
  /** Named at the end of the words, it leaves room for the next. */
  const name = (text: string, from: number, to: number, id?: string) => type(`${text} `, from, to + Number(view.state.sliceDoc(to, to + 1) === " "), putTag.of({ at: from, text, ...(id && { id }) }));
  return {
    places,
    links,
    element: view.contentDOM,
    words: () => known,
    focus: () => view.focus(),
    type: (words, from, to) => {
      // A command or a skill that was picked is one thing from then on.
      const run = runsIn(words, useCommands.getState()[chat.id] ?? [])[0];
      if (run && words === `/${run.entry.name} `) name(words.trimEnd(), from, to);
      else type(words, from, to);
    },
    mention: (who, from, to) => name(`@${who.name}`, from, to, who.id),
    file: ({ relative }, from, to) => name(`@${relative}`, from, to),
    typeWord: (word) => {
      const { from, to } = view.state.selection.main;
      type(from > 0 && /\S/.test(view.state.sliceDoc(from - 1, from)) && !itemStarts(view.state, from) ? ` ${word}` : word, from, to);
    },
    hold: (held, words) => {
      const { from, to } = view.state.selection.main;
      view.dispatch({
        ...(words && { changes: { from, to, insert: words }, selection: { anchor: from + words.length }, scrollIntoView: true }),
        effects: setExtras.of(held),
        annotations: isolateHistory.of("full"),
        userEvent: "input.pick",
      });
    },
    leave: ask.leave,
    follow: read,
    hint: (hint) => view.dispatch({ effects: hinted.reconfigure(placeholder(hint)) }),
    stop: () => {
      for (const stop of stops) stop();
      links.close();
      view.destroy();
    },
  };
}

const itemStarts = (state: EditorState, at: number) => state.doc.lineAt(at).from + (itemAt(state, at)?.opens ?? -1) === at;
