import type { Asked, Mention } from "../../../lib/composing";
import type { Extra } from "../../../lib/extras";
import type { ProjectFile } from "../../../lib/types";
import { plainField } from "./plainField";
import type { RichField } from "./rich/richField";

type Who = { id: string; name: string };

/** What goes with the words is this from now on. `words`: typed at the caret with it, as one thing to undo. */
export type Hold = (extras: readonly Extra[], words?: string) => void;

export type Field = {
  /** What has the keys. */
  element: HTMLElement;
  words: () => string;
  focus: () => void;
  /** Types in the place of what is there from `from` to `to`, as the person would: it can be undone. */
  type: (words: string, from: number, to: number) => void;
  /** Names someone there, by who it is: another may have the same name. */
  mention: (who: Who, from: number, to: number) => void;
  /** Names a file there, by its place in the chat's folder. */
  file: (file: ProjectFile, from: number, to: number) => void;
  /** At the caret, as a word of its own. */
  typeWord: (word: string) => void;
  hold: Hold;
  /** What is asked at the caret is left as the words it is. */
  leave: () => void;
  hint: (hint: string) => void;
  /** Its chat has another id, and its draft may be another. */
  follow: (sessionId: string) => void;
  stop: () => void;
};

/** What was typed before the rest of the field was here, for it to be undone there too. */
export type Step = { text: string; named: readonly Mention[]; caret: number; at: number };
/** A field as the next one takes it up. */
export type Left = { steps: readonly Step[]; from: number; to: number; scroll: number; keys: boolean };

type Rich = typeof import("./rich");
export type Heard = { asked: (asked: Asked | null) => void; rich: (rich: RichField | null) => void };

let rich: Rich | null = null;
/** The part that draws lists, links and tags. It is not in the first load: one can type before it is here. */
export const getRich = () => import("./rich").then((module) => (rich = module));

/**
 * The field of a chat, in a place of its own that nobody else draws in. It is a plain one until the rest is here, and until the window has nothing
 * else to do; then that takes its place with the words, the caret and what can be undone.
 */
export function openField(place: HTMLElement, sessionId: string, hint: string, heard: Heard): Field {
  const chat = { id: sessionId };
  let said = hint;
  let over = false;
  let idle = 0;
  const grew = new ResizeObserver(() => {
    place.style.height = `${field.element.closest<HTMLElement>("[data-field]")!.offsetHeight}px`;
  });
  const plain = rich ? null : plainField(place, chat, heard.asked);
  plain?.hint(said);
  let field: Field = plain ?? openRich();
  watch();

  function openRich(left?: Left): Field {
    const made = rich!.richField(place, chat, heard.asked, said, left);
    heard.rich(made);
    return made;
  }
  function watch() {
    grew.disconnect();
    grew.observe(field.element.closest("[data-field]")!);
  }
  const swap = () => {
    // Letters that are being composed are the plain one's until they are words.
    if (over || !plain || !plain.whenFree(swap)) return;
    const left = plain.left();
    field = openRich(left);
    watch();
    if (left.keys) field.focus();
    plain.stop();
  };
  if (plain)
    void getRich().then(
      () => (idle = requestIdleCallback(swap, { timeout: 500 })),
      // Away from what serves it, one goes on writing in this one.
      () => {},
    );

  const now = <Args extends unknown[], Answer>(act: (field: Field, ...args: Args) => Answer) => (...args: Args) => act(field, ...args);
  return {
    get element() {
      return field.element;
    },
    words: now((field) => field.words()),
    focus: now((field) => field.focus()),
    type: now((field, words: string, from: number, to: number) => field.type(words, from, to)),
    mention: now((field, who: Who, from: number, to: number) => field.mention(who, from, to)),
    file: now((field, file: ProjectFile, from: number, to: number) => field.file(file, from, to)),
    typeWord: now((field, word: string) => field.typeWord(word)),
    hold: now((field, extras: readonly Extra[], words?: string) => field.hold(extras, words)),
    leave: now((field) => field.leave()),
    hint: (hint) => {
      if (hint === said) return;
      said = hint;
      field.hint(hint);
    },
    follow: (sessionId) => {
      chat.id = sessionId;
      field.follow(sessionId);
    },
    stop: () => {
      over = true;
      cancelIdleCallback(idle);
      grew.disconnect();
      field.stop();
      heard.rich(null);
    },
  };
}
