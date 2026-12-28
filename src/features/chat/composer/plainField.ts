import { follow, type Asked } from "../../../lib/composing";
import { isLongPaste } from "../../../lib/extras";
import { changeDraft, draftOf, useDrafts } from "../../../state/drafts";
import { sayWriting } from "../../../state/writingTo";
import { asker, type Chat } from "./asker";
import type { Field, Left, Step } from "./field";

/** How many steps are remembered for the field that comes after. */
const STEPS = 200;

/** `whenFree`: whether the field can be left now, and else it is asked again once it can. */
type Plain = Field & { left: () => Left; whenFree: (again: () => void) => boolean };

/** Ties a plain field to a chat's draft. The browser holds the words, so typing draws nothing; what is written from elsewhere lands here. */
export function plainField(place: HTMLElement, chat: Chat, onAsked: (asked: Asked | null) => void): Plain {
  const field = document.createElement("textarea");
  field.rows = 1;
  field.dataset.field = "";
  field.dataset.write = "";
  field.ariaLabel = "Message";
  const steps: Step[] = [];
  const ask = asker(chat, onAsked);
  let composing = false;
  let free: (() => void) | null = null;

  const look = () => {
    const { value, selectionStart: caret, selectionEnd } = field;
    if (caret !== selectionEnd || document.activeElement !== field) return ask.look(null);
    const from = value.lastIndexOf("\n", caret - 1) + 1;
    const end = value.indexOf("\n", caret);
    ask.look({ line: value.slice(from, end < 0 ? undefined : end), from, caret: caret - from });
  };
  const step = (outside = false) => {
    if (outside) steps.length = 0;
    const { text, named } = draftOf(useDrafts.getState(), chat.id);
    steps.push({ text, named, caret: field.selectionStart, at: Date.now() });
    if (steps.length > STEPS) steps.shift();
  };
  const typed = () => {
    const { value, selectionStart } = field;
    changeDraft(chat.id, ({ text, named }) => ({ text: value, named: follow(named, text, value, selectionStart) }));
    sayWriting(chat.id, value);
    step();
    look();
  };
  const read = () => {
    const { text } = draftOf(useDrafts.getState(), chat.id);
    if (text === field.value) return;
    field.value = text;
    step(true);
    look();
  };
  const composes = ({ type }: Event) => {
    composing = type === "compositionstart";
    if (composing || !free) return;
    const again = free;
    free = null;
    // Its last letters land after this.
    setTimeout(again);
  };

  const hold: Field["hold"] = (extras, words) => {
    changeDraft(chat.id, () => ({ extras }));
    if (words) type(words, field.selectionStart, field.selectionEnd);
  };
  const paste = (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n") ?? "";
    if (!isLongPaste(text)) return;
    event.preventDefault();
    if (field.selectionStart !== field.selectionEnd) type("", field.selectionStart, field.selectionEnd);
    hold([...(draftOf(useDrafts.getState(), chat.id).extras ?? []), { id: crypto.randomUUID(), kind: "paste", text }]);
  };

  place.append(field);
  read();
  step(true);
  look();
  field.addEventListener("input", typed);
  field.addEventListener("paste", paste);
  field.addEventListener("blur", look);
  field.addEventListener("compositionstart", composes);
  field.addEventListener("compositionend", composes);
  document.addEventListener("selectionchange", look);
  const stopReading = useDrafts.subscribe(read);

  const type = (words: string, from: number, to: number) => {
    field.focus();
    field.setSelectionRange(from, to);
    document.execCommand(words ? "insertText" : "delete", false, words);
  };
  return {
    element: field,
    words: () => field.value,
    focus: () => field.focus({ preventScroll: true }),
    type,
    mention: ({ id, name }, from, to) => {
      type(`@${name} `, from, to);
      changeDraft(chat.id, ({ named }) => ({ named: [...named, { id, name, at: from }] }));
      steps.push({ ...steps.pop()!, named: draftOf(useDrafts.getState(), chat.id).named });
    },
    file: ({ relative }, from, to) => type(`@${relative} `, from, to),
    typeWord: (word) => {
      const { value, selectionStart, selectionEnd } = field;
      type(/\S$/.test(value.slice(0, selectionStart)) ? ` ${word}` : word, selectionStart, selectionEnd);
    },
    hold,
    leave: ask.leave,
    follow: read,
    hint: (hint) => {
      field.placeholder = hint;
    },
    left: () => ({ steps, from: field.selectionStart, to: field.selectionEnd, scroll: field.scrollTop, keys: document.activeElement === field }),
    whenFree: (again) => {
      if (composing) free = again;
      return !composing;
    },
    stop: () => {
      stopReading();
      document.removeEventListener("selectionchange", look);
      field.remove();
    },
  };
}
