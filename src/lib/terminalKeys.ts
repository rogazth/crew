/** What a key means in a terminal, before the program in it gets it. */
export type KeyMeaning =
  | { does: "program" }
  /** The window's own shortcuts, and what the system does with its keys. */
  | { does: "window" }
  | { does: "type"; text: string }
  | { does: "copy" | "paste" | "all" | "clear" | "find" | "leave" }
  | { does: "scroll"; to: "top" | "bottom" };

type Key = Pick<KeyboardEvent, "type" | "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;
/** What each key types alone on this keyboard, by its `code`. */
export type Layout = Pick<ReadonlyMap<string, string>, "get">;

const PROGRAM: KeyMeaning = { does: "program" };
const WINDOW: KeyMeaning = { does: "window" };
const type = (text: string): KeyMeaning => ({ does: "type", text });

/** The keys that edit a line in any field of a Mac, as a shell knows them. */
const MAC_EDITS: Record<string, KeyMeaning> = {
  a: { does: "all" },
  f: { does: "find" },
  k: { does: "clear" },
  Backspace: type("\x15"),
  Delete: type("\x0b"),
  ArrowLeft: type("\x01"),
  ArrowRight: type("\x05"),
  ArrowUp: { does: "scroll", to: "top" },
  ArrowDown: { does: "scroll", to: "bottom" },
};

/** Elsewhere Control is the shell's, so what is about the terminal has Shift too. */
const CONTROL_SHIFT: Record<string, KeyMeaning> = {
  a: { does: "all" },
  c: { does: "copy" },
  f: { does: "find" },
  k: { does: "clear" },
  v: { does: "paste" },
};

const BY_WORD: Record<string, string> = { Backspace: "\x1b\x7f", Delete: "\x1bd", ArrowLeft: "\x1bb", ArrowRight: "\x1bf" };

/** A US keyboard's, alone and with Shift, for when this one's is not known. */
const US: Record<string, [string, string]> = { Comma: [",", "<"], Period: [".", ">"], Slash: ["/", "?"], Minus: ["-", "_"], Equal: ["=", "+"], Semicolon: [";", ":"], Quote: ["'", '"'] };

/** Those of Polish, which has no keys of its own for them: ł and ź are on others than their letter's. */
const POLISH = /^[ąćęłńśźż]$/;

/** Whether ⌥ writes a letter of a language: the key's own with a mark on it, as ā on A. A US keyboard also puts å and ç there, and few who have one write them. */
const isWritten = (key: string, plain: string | undefined): boolean => POLISH.test(key) || (key !== plain && !/^[åç]$/.test(key) && key.normalize("NFD").replace(/\p{M}/gu, "") === plain);

/**
 * ⌥ on a Mac is two keys in one. It types what the keyboard has no other key for, as @, [ and ~ on a Spanish one, and accents: those stay.
 * It is also Meta, which a shell's own keys use (⌥B, ⌥.): so it is where it would type what nobody writes there, as ∫ or ≥.
 */
function macOption({ key, code, shiftKey }: Key, layout: Layout | null): KeyMeaning {
  if (key === "Dead" || key === "Process" || [...key].length !== 1) return PROGRAM;
  // Not the space that shows as one and no shell takes for one.
  if (code === "Space") return type(" ");
  if (/^[!-/:-@[-`{-~€¿¡]$/.test(key)) return PROGRAM;
  const plain = layout?.get(code) ?? /^(?:Key|Digit)(.)$/.exec(code)?.[1]?.toLowerCase();
  if (isWritten(key.toLowerCase(), plain)) return PROGRAM;
  if (plain && /^[\p{L}\d]$/u.test(plain)) return type(`\x1b${shiftKey ? plain.toUpperCase() : plain}`);
  const mark = plain && !shiftKey ? plain : US[code]?.[shiftKey ? 1 : 0];
  return mark ? type(`\x1b${mark}`) : PROGRAM;
}

export function meaningOf(event: Key, { isMac, kitty, layout = null }: { isMac: boolean; /** The program asked for every key as it is. */ kitty: boolean; layout?: Layout | null }): KeyMeaning {
  const { key, code, metaKey, ctrlKey, altKey, shiftKey } = event;
  const down = event.type === "keydown";
  if (ctrlKey && !metaKey && !altKey) {
    if (key === "Tab") return WINDOW;
    if (key === "F6") return down ? { does: "leave" } : WINDOW;
  }
  if (isMac && metaKey) return (down && !ctrlKey && !altKey && !shiftKey && MAC_EDITS[key]) || WINDOW;
  if (!isMac && ctrlKey) {
    const letter = key.toLowerCase();
    if (shiftKey && !altKey && CONTROL_SHIFT[letter]) return down ? CONTROL_SHIFT[letter] : WINDOW;
    // What the window has with more than Control, and the workspaces by their number: no shell uses those.
    if ((shiftKey || altKey) && /^[a-z[\]{}]$/.test(letter)) return WINDOW;
    if (!shiftKey && !altKey && /^[1-9]$/.test(key)) return WINDOW;
  }
  if (!down) return PROGRAM;

  const alone = !metaKey && !ctrlKey;
  // A line more, not the end of what is written: what the programs that take several lines read.
  if (alone && shiftKey && !altKey && key === "Enter") return kitty ? PROGRAM : type("\x1b\r");
  if (ctrlKey && !metaKey && !altKey && !shiftKey && key === "Backspace") return type("\x17");
  if (alone && altKey && !shiftKey && BY_WORD[key]) return type(BY_WORD[key]);
  if (isMac && alone && altKey && code) return macOption(event, layout);
  return PROGRAM;
}
