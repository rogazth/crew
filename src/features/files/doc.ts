import { historyField, isolateHistory, redo, undo } from "@codemirror/commands";
import { Annotation, type ChangeSet, Compartment, EditorState, Text, Transaction, type ChangeSpec, type StateEffect, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { create } from "zustand";
import { client } from "../../lib/client";
import { failureText } from "../../lib/failure";
import { fileKey, type FilePlace } from "../../lib/filePlace";
import { problemOf, problemText, type FileProblem } from "../../lib/fileProblem";
import { closeText, indentIn, isBinary, openText, stampOf, type Shape } from "../../lib/fileText";
import { forgetDown } from "../../lib/left";
import { languageOf, loadLanguage } from "../../lib/languages";
import { fileOf } from "../../lib/paths";
import type { WroteText } from "../../lib/protocol";
import { lineChanges } from "../../lib/textChanges";
import { isUnsaved, onFileClosed, setUnsaved, typedIn } from "../../state/fileEdits";
import { written, type Written } from "../../state/fileWritten";
import { showToast } from "../../state/toasts";
import { looks } from "./look";
import { setMode, useModes } from "./modes";

/** What a file's page draws of it. */
export type Shown = {
  /** Null: its text is here. */
  stage: "reading" | FileProblem | null;
  /** The disk has another text than the one this was written over, or no file. `saving`: found when it was to be saved. */
  clash: { is: "changed" | "gone"; saving: boolean } | null;
  /** Why it could not be saved. */
  failed: string | null;
  busy: boolean;
  /** Its text is another, with nobody writing it here. */
  turn: number;
};

export const useShown = create<Record<string, Shown>>()(() => ({}));
const NEW: Shown = { stage: "reading", clash: null, failed: null, busy: false, turn: 0 };
export const shownOf = (state: Record<string, Shown>, key: string): Shown => state[key] ?? NEW;

const fromDisk = Annotation.define<true>();
/** How long after the last key what is written is put away: longer for a large one, which takes longer to put. */
const putAfter = (length: number) => (length > 1_000_000 ? 1500 : 300);
/** Its colours would come later than whoever reads it, or never end in one line. */
const PLAIN = { length: 3_000_000, line: 20_000 };

/** How many times a save is tried on a file that somebody else is writing too. */
const TRIES = 3;

let told = false;
/** Said once: it is about the window, and not about one file. */
function notKept(failure: unknown) {
  console.warn("files: not kept", failure);
  if (told) return;
  told = true;
  showToast({ about: "files:kept", title: "Unsaved changes can’t be kept", text: "Save before you close the window", waits: true });
}

const linesOf = (text: string, end: Shape["end"]) => text.split(end);

/** What a page that is not its text does with it (Sheet.tsx): the bars over it act on this one. */
export type Cells = {
  picked: () => string;
  /** Goes to the next one from where the person is, or only counts them. */
  find: (query: string, go: boolean) => { at: number; count: number } | null;
  step: (by: 1 | -1) => void;
  replace: (words: string, all: boolean) => void;
  goTo: (line: number) => void;
  /** Nothing is looked for any more. */
  leave: () => void;
  /** The keys come back to it. */
  focus: () => void;
};

/**
 * A text file that is open, whether or not its page shows: its words, what can be undone, where the person is in it, and what the disk had when it was last
 * read. The disk is never written over without having read it right before, and what is written here is never lost without a question.
 */
export class Doc {
  readonly key: string;
  private readonly name: string;
  private state: EditorState | null = null;
  view: EditorView | null = null;
  /** While it shows as a sheet, and not as its text. */
  cells: Cells | null = null;
  private readonly hearing = new Set<(changes: ChangeSet) => void>();
  /** What the disk had, as this shows it. Null while that is not known. */
  private base: Text | null = null;
  private stamp = "";
  /** What was sent to be saved and may be on the disk, though nobody said so. */
  private readonly sent = new Set<string>();
  /** What an earlier window left of it could not be read: it is not written over. */
  private unread = false;
  private shape: Shape = { mark: false, end: "\n" };
  private readonly language = new Compartment();
  private readonly ends = new Compartment();
  private place: StateEffect<unknown> | null = null;
  private going: Promise<void> = Promise.resolve();
  private asked = false;
  private putting: ReturnType<typeof setTimeout> | undefined;
  private over = false;

  constructor(private readonly at: FilePlace) {
    this.key = fileKey(at);
    this.name = fileOf(at.path);
  }

  private show(change: Partial<Shown>) {
    if (!this.over) useShown.setState((all) => ({ [this.key]: { ...shownOf(all, this.key), ...change } }));
  }

  /** One thing at a time, in order: a look at the disk never passes a save. */
  private inTurn(act: () => Promise<void>): Promise<void> {
    this.going = this.going.then(() => (this.over ? undefined : act()));
    return this.going;
  }

  /** Reads the disk: the first time to open the file, and then to see whether it changed. */
  look() {
    void this.inTurn(async () => {
      if (!this.asked && !(await this.bringBack())) return;
      this.asked = true;
      try {
        this.meet(await this.read());
      } catch (failure) {
        // Its text is here already: it is looked at again later.
        if (!this.state) this.show({ stage: problemOf(failure) });
      }
    });
  }

  /** What was written and not saved before the window opened. False: there is some, and it can't be read. */
  private async bringBack(): Promise<boolean> {
    let held: Written | undefined;
    try {
      held = await written.get(this.key);
    } catch (failure) {
      console.warn("files: not read", failure);
      this.unread = true;
      if (isUnsaved(this.key)) this.show({ stage: { is: "other", said: "What you wrote here could not be read" } });
      return !isUnsaved(this.key);
    }
    this.unread = false;
    setUnsaved(this.key, held !== undefined);
    if (!held) return true;
    if (!useModes.getState()[this.key]) setMode(this.key, "edit");
    for (const stamp of held.sent ?? []) this.sent.add(stamp);
    this.shape = held.shape;
    this.stamp = held.from;
    this.state = EditorState.fromJSON({ doc: held.text, selection: held.selection, history: held.history }, { extensions: this.extensions(held.text) }, { history: historyField });
    this.show({ stage: null });
    void this.colour();
    return true;
  }

  /** The text the disk has, or null when it has no file. */
  private async read(): Promise<string | null> {
    try {
      const raw = await client.request<string>("read_text_file", { path: this.at.path }, this.at.envId);
      if (isBinary(raw)) throw new Error("stream did not contain valid UTF-8");
      return raw;
    } catch (failure) {
      if (this.state && problemOf(failure).is === "gone") return null;
      throw failure;
    }
  }

  private extensions(text: string) {
    return [
      looks(this.name, indentIn(text)),
      this.ends.of(EditorState.lineSeparator.of(this.shape.end)),
      this.language.of([]),
      EditorView.updateListener.of(({ state, docChanged, changes, transactions }) => {
        this.state = state;
        if (docChanged) this.changed(changes, transactions.some((one) => one.annotation(fromDisk)));
      }),
    ];
  }

  private start(raw: string) {
    const { text, ...shape } = openText(raw);
    this.shape = shape;
    this.stamp = stampOf(raw);
    this.base = Text.of(linesOf(text, shape.end));
    this.state = EditorState.create({ doc: this.base, extensions: this.extensions(text) });
    this.show({ stage: null, clash: null, failed: null });
    void this.colour();
  }

  private async colour() {
    const name = languageOf(this.name);
    const { doc } = this.state!;
    if (!name || doc.length > PLAIN.length) return;
    for (const line of doc.iterLines()) if (line.length > PLAIN.line) return;
    const language = await loadLanguage(name).catch(() => null);
    if (language && !this.over) this.apply({ effects: this.language.reconfigure(language) });
  }

  private apply(spec: TransactionSpec) {
    if (this.view) return this.view.dispatch(spec);
    this.turn(this.state!.update(spec));
  }

  private turn(turn: Transaction) {
    this.state = turn.state;
    if (!turn.docChanged) return;
    this.changed(turn.changes, turn.annotation(fromDisk) === true);
    this.show({ turn: shownOf(useShown.getState(), this.key).turn + 1 });
  }

  /** What the disk has now, against what is here. It is taken in by itself while there is nothing unsaved. */
  private meet(raw: string | null, saving = false): "same" | "taken" | "clash" {
    if (!this.state) {
      this.start(raw ?? "");
      return "taken";
    }
    if (raw === null) {
      if (isUnsaved(this.key)) this.show({ clash: { is: "gone", saving } });
      // Nothing is lost: its words are here for who wants them back.
      else this.show({ stage: { is: "gone" } });
      return "clash";
    }
    const { text, ...shape } = openText(raw);
    const stamp = stampOf(raw);
    const disk = Text.of(linesOf(text, shape.end));
    const known = stamp === this.stamp;
    if (known) this.base ??= disk;
    // A save whose answer was lost: it is the person's own.
    const own = this.sent.has(stamp);
    if (known || own || disk.eq(this.state.doc)) {
      // Whoever wrote it, what is there is what is here; how its lines end is the disk's word.
      if (!known) this.settle(disk, own ? this.shape : shape, stamp);
      this.show({ stage: null, clash: null });
      this.weigh();
      // What could not be saved is.
      if (!isUnsaved(this.key)) this.show({ failed: null });
      return "same";
    }
    if (isUnsaved(this.key)) {
      this.show({ stage: null, clash: { is: "changed", saving } });
      return "clash";
    }
    this.take(disk, shape, stamp);
    return "taken";
  }

  private settle(base: Text, shape: Shape, stamp: string) {
    this.base = base;
    this.stamp = stamp;
    if (shape.end !== this.shape.end) this.apply({ effects: this.ends.reconfigure(EditorState.lineSeparator.of(shape.end)) });
    this.shape = shape;
  }

  /** Puts the disk's text here, changing only the lines that are others: who reads it stays where they are. */
  private take(disk: Text, shape: Shape, stamp: string, undoable = false) {
    const { doc } = this.state!;
    this.settle(disk, shape, stamp);
    const changes = lineChanges(doc.toJSON(), disk.toJSON()).map(({ from, to, lines }): ChangeSpec => {
      if (from === to) return from < doc.lines ? { from: doc.line(from + 1).from, insert: Text.of([...lines, ""]) } : { from: doc.length, insert: Text.of(["", ...lines]) };
      if (lines.length > 0) return { from: doc.line(from + 1).from, to: doc.line(to).to, insert: Text.of([...lines]) };
      return from === 0 ? { from: 0, to: doc.line(to + 1).from } : { from: doc.line(from).to, to: doc.line(to).to };
    });
    this.apply({ changes, annotations: [fromDisk.of(true), Transaction.addToHistory.of(undoable)] });
    this.show({ stage: null, clash: null, failed: null });
    this.weigh();
  }

  private changed(changes: ChangeSet, byDisk: boolean) {
    this.weigh();
    for (const hear of this.hearing) hear(changes);
    if (!byDisk) typedIn(this.key);
  }

  /** Whether there is something unsaved, and puts it away when there is. */
  private weigh() {
    // Until the disk was read, what was brought back is unsaved.
    const unsaved = this.base === null || !this.state!.doc.eq(this.base);
    if (unsaved !== isUnsaved(this.key)) {
      setUnsaved(this.key, unsaved);
      if (!unsaved) void written.drop(this.key).catch(() => {});
      // Undone by hand, there is nothing to choose: the disk's comes in.
      if (!unsaved && shownOf(useShown.getState(), this.key).clash) this.look();
    }
    clearTimeout(this.putting);
    this.putting = unsaved ? setTimeout(() => this.put(), putAfter(this.state!.doc.length)) : undefined;
  }

  /** Puts away what is written, for a window that opens again. */
  put() {
    if (!this.putting || !this.state) return;
    clearTimeout(this.putting);
    this.putting = undefined;
    const { doc, selection, history } = this.state.toJSON({ history: historyField });
    void this.keep({ at: this.at, text: doc, shape: this.shape, from: this.stamp, sent: [...this.sent], selection, history }).catch(notKept);
  }

  private async keep(held: Written) {
    if (this.unread && (await written.get(this.key))) throw new Error("There is something kept that was not read");
    this.unread = false;
    await written.put(this.key, held);
  }

  save() {
    if (!this.state || shownOf(useShown.getState(), this.key).clash) return;
    void this.attempt(async () => {
      for (let tries = 0; tries < TRIES; tries += 1) {
        if (this.meet(await this.read(), true) !== "same" || !isUnsaved(this.key)) return;
        if (await this.store(this.stamp)) return;
      }
      throw new Error("Something else keeps writing this file. Try again");
    });
  }

  /** Mine stay. When they were to be saved, they are. */
  keepMine() {
    const { clash } = shownOf(useShown.getState(), this.key);
    void this.attempt(async () => {
      const raw = await this.read();
      // What the disk has is known now, and written over by whoever saves this.
      const { text, ...shape } = openText(raw ?? "");
      if (raw !== null) this.settle(Text.of(linesOf(text, shape.end)), shape, stampOf(raw));
      this.show({ clash: null });
      if (raw !== null && !clash?.saving) return this.weigh();
      // Another one was written since: it is another question.
      if (!(await this.store(raw === null ? "" : this.stamp))) this.meet(await this.read(), true);
    });
  }

  /** The disk's stay. Mine can be undone back. */
  takeTheirs() {
    void this.attempt(async () => {
      const raw = await this.read();
      if (raw === null) return this.show({ clash: { is: "gone", saving: false } });
      const { text, ...shape } = openText(raw);
      this.take(Text.of(linesOf(text, shape.end)), shape, stampOf(raw), true);
    });
  }

  /** Writes again a file that is gone. */
  putBack() {
    void this.attempt(async () => {
      if (await this.store("")) return;
      // There is one again, and what is here is no longer what the disk had.
      this.base = null;
      this.weigh();
      this.meet(await this.read(), true);
    });
  }

  private attempt(act: () => Promise<void>) {
    return this.inTurn(async () => {
      this.show({ busy: true, failed: null });
      try {
        await act();
        this.show({ busy: false });
      } catch (failure) {
        const problem = problemOf(failure);
        this.show({ busy: false, failed: problem.is === "binary" || problem.is === "folder" ? problemText(problem) : failureText(failure) });
      }
    });
  }

  /** `expect`: the stamp of what the disk had right before, empty for no file. False: it had something else by then, and nothing was written. An older crewd does not look. */
  private async store(expect: string): Promise<boolean> {
    // Typing goes on meanwhile: what is saved is this.
    const { doc } = this.state!;
    const raw = closeText(doc.iterLines(), this.shape);
    const stamp = stampOf(raw);
    const again = this.sent.has(stamp);
    this.sent.add(stamp);
    // A window that opens before the answer knows whose it is, too.
    this.weigh();
    this.put();
    const wrote = await client.request<WroteText | null>("write_text_file", { path: this.at.path, contents: raw, expect }, this.at.envId);
    if (wrote?.conflict) {
      if (!again) this.sent.delete(stamp);
      return false;
    }
    this.sent.clear();
    this.base = doc;
    this.stamp = stamp;
    this.show({ stage: null, clash: null });
    this.weigh();
    return true;
  }

  dismiss() {
    this.show({ failed: null });
  }

  /** Shows it in a page. The answer takes it out, and it is as it was the next time. */
  open(parent: HTMLElement): () => void {
    const view = (this.view = new EditorView({ state: this.state!, parent, ...(this.place && { scrollTo: this.place }) }));
    // One that goes before it was laid out was nowhere.
    let laid = false;
    view.requestMeasure({ read: () => void (laid = true) });
    return () => {
      if (laid) this.place = view.scrollSnapshot();
      this.state = view.state;
      if (this.view === view) this.view = null;
      view.destroy();
    };
  }

  /** Goes to a line, in the middle of the page. */
  goTo(line: number, column = 1) {
    if (this.cells) return this.cells.goTo(line);
    if (!this.state) return;
    const at = this.state.doc.line(Math.max(1, Math.min(line, this.state.doc.lines)));
    const anchor = Math.min(at.to, at.from + Math.max(0, column - 1));
    this.apply({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
  }

  /** Writes in it from a page that is not its text. It is undone as one thing. */
  write(changes: readonly ChangeSpec[]) {
    if (changes.length > 0) this.apply({ changes, annotations: isolateHistory.of("full") });
  }

  undo = () => void undo({ state: this.state!, dispatch: (one) => this.turn(one) });
  redo = () => void redo({ state: this.state!, dispatch: (one) => this.turn(one) });

  /** Hears what changes in its text, whoever does it. The answer ends it. */
  hear(listener: (changes: ChangeSet) => void): () => void {
    this.hearing.add(listener);
    return () => void this.hearing.delete(listener);
  }

  get lines(): Text {
    return this.state?.doc ?? Text.empty;
  }

  /** Its words are here, whether or not the disk has them. */
  get has(): boolean {
    return this.state !== null;
  }

  text(): string {
    return this.state?.doc.toString() ?? "";
  }

  /** No tab has it any more. What is unsaved then, nobody let go of. */
  end() {
    if (isUnsaved(this.key)) this.put();
    this.over = true;
    clearTimeout(this.putting);
  }
}

const docs = new Map<string, Doc>();

export function docOf(place: FilePlace): Doc {
  const key = fileKey(place);
  const held = docs.get(key) ?? new Doc(place);
  docs.set(key, held);
  return held;
}

onFileClosed((key) => {
  docs.get(key)?.end();
  docs.delete(key);
  forgetDown("file", key);
  useShown.setState(({ [key]: _, ...rest }) => rest, true);
});

const putAll = () => docs.forEach((doc) => doc.put());
window.addEventListener("pagehide", putAll);
document.addEventListener("visibilitychange", putAll);
