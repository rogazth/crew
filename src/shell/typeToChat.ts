import { fieldSeen } from "../state/fieldFocus";
import { useViewer } from "../state/viewer";

/** What takes letters, or has keys of its own: a field, a page, a terminal, what finds its rows by typing, whatever is open over the window, and a card that asks something. */
const HAS_KEYS =
  "input, textarea, select, webview, iframe, video, audio, [contenteditable]:not([contenteditable=false]), [role=tree], [role=grid], [role=listbox], [role=combobox], [role=menu], [role=slider], [role=radiogroup], [role=dialog], [role=alertdialog], .floats, .ask";
/** Open over the window, it is what one is at though nothing in it has the keys. */
const OVER = "[aria-modal=true][data-open], .floats[data-open]:is([role=menu], [role=listbox]), .floats[data-open] :is([role=menu], [role=listbox])";

type Pressed = Pick<KeyboardEvent, "key" | "keyCode" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing" | "getModifierState">;

/** Whether a key writes something: a letter, a number, a sign, an accent that waits for its letter, or the first of an input method; or it pastes. A space presses a button, or scrolls. */
export function writes({ key, keyCode, ctrlKey, metaKey, altKey, isComposing, getModifierState }: Pressed, isMac: boolean): boolean {
  if (isComposing) return false;
  // AltGr is Ctrl and Alt on some keyboards, and it is how some signs are written.
  const third = getModifierState("AltGraph");
  if ((isMac ? metaKey && !ctrlKey : ctrlKey && !metaKey) && !altKey && key.toLowerCase() === "v") return true;
  if (metaKey || ((ctrlKey || (altKey && !isMac)) && !third)) return false;
  return key === "Dead" || key === "Process" || keyCode === 229 || ([...key].length === 1 && key.trim() !== "");
}

/**
 * Someone who types with the keys nowhere means the chat that is in sight: its field takes them, and the browser puts that very key in it.
 * `better`: whether a field is on the side the person used last.
 */
export function typeToChat(event: KeyboardEvent, isMac: boolean, better: (field: HTMLElement) => boolean) {
  const at = document.activeElement;
  if (event.defaultPrevented || !writes({ ...pick(event), getModifierState: (name) => event.getModifierState(name) }, isMac)) return;
  if (at?.closest(HAS_KEYS) || useViewer.getState().open || document.querySelector(OVER)) return;
  fieldSeen(better)?.focus();
}

const pick = ({ key, keyCode, ctrlKey, metaKey, altKey, shiftKey, isComposing }: KeyboardEvent) => ({ key, keyCode, ctrlKey, metaKey, altKey, shiftKey, isComposing });
