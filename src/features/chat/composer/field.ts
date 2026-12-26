import { askedAt, follow, type Asked } from "../../../lib/composing";
import { namedIn } from "../../../state/composer";
import { changeDraft, draftOf, useDrafts } from "../../../state/drafts";

export type Field = {
  focus: () => void;
  /** Types in the place of what is there from `from` to `to`, as the person would: it can be undone. */
  type: (words: string, from: number, to: number) => void;
  /** Names someone there, by who it is: another may have the same name. */
  mention: (who: { id: string; name: string }, from: number, to: number) => void;
  /** At the caret, as a word of its own. */
  typeWord: (word: string) => void;
  /** What is asked at the caret is left as the words it is. */
  leave: () => void;
  stop: () => void;
};

/**
 * Ties the field to a chat's draft. The browser holds the words, so typing draws nothing; what is written from elsewhere lands here. Says what
 * is asked at the caret when that changes. The box around the field follows its height.
 */
export function bindField(field: HTMLTextAreaElement, sessionId: string, onAsked: (asked: Asked | null) => void): Field {
  const box = field.parentElement!;
  // Said once at the start, whatever it is: the field may have been another chat's.
  let asked = "";
  let left: number | null = null;

  const look = () => {
    const { value, selectionStart: caret, selectionEnd } = field;
    const now = caret === selectionEnd && document.activeElement === field ? askedAt(value, caret, value.includes("@") ? namedIn(sessionId) : []) : null;
    if (now?.start !== left) left = null;
    const next = left === null ? now : null;
    if (JSON.stringify(next) === asked) return;
    asked = JSON.stringify(next);
    onAsked(next);
  };
  const typed = () => {
    const { value, selectionStart } = field;
    changeDraft(sessionId, ({ text, named }) => ({ text: value, named: follow(named, text, value, selectionStart) }));
    look();
  };
  const read = () => {
    const { text } = draftOf(useDrafts.getState(), sessionId);
    if (text === field.value) return;
    field.value = text;
    look();
  };
  const grew = new ResizeObserver(() => {
    box.style.height = `${field.offsetHeight}px`;
  });

  read();
  look();
  grew.observe(field);
  field.addEventListener("input", typed);
  field.addEventListener("blur", look);
  document.addEventListener("selectionchange", look);
  const stopReading = useDrafts.subscribe(read);

  const type = (words: string, from: number, to: number) => {
    field.focus();
    field.setSelectionRange(from, to);
    document.execCommand(words ? "insertText" : "delete", false, words);
  };
  return {
    focus: () => field.focus({ preventScroll: true }),
    type,
    mention: ({ id, name }, from, to) => {
      type(`@${name} `, from, to);
      changeDraft(sessionId, ({ named }) => ({ named: [...named, { id, name, at: from }] }));
    },
    typeWord: (word) => {
      const { value, selectionStart, selectionEnd } = field;
      type(/\S$/.test(value.slice(0, selectionStart)) ? ` ${word}` : word, selectionStart, selectionEnd);
    },
    leave: () => {
      left = (JSON.parse(asked) as Asked | null)?.start ?? null;
      look();
    },
    stop: () => {
      stopReading();
      grew.disconnect();
      field.removeEventListener("input", typed);
      field.removeEventListener("blur", look);
      document.removeEventListener("selectionchange", look);
    },
  };
}
