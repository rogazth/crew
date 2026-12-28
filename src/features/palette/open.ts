import { usePalette } from "../../state/palette";
import { goToSide, useTabs } from "../../state/tabs";

/** Where the keys were when it opened: the field takes them as soon as it is there, and then nobody knows. */
let from: Element | null = null;
/** Gives them back, if that is still there. The side in use is what it is now: the right one may have been shown from here. */
export function giveKeysBack() {
  const { side } = useTabs.getState();
  if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus({ preventScroll: true });
  goToSide(side);
}

/** Opens the palette. A menu that is open would stay over it, and it closes with its own key. */
export function openPalette() {
  const menu = document.querySelector("[role=menu][data-open]");
  from = menu ? document.querySelector("[aria-haspopup=menu][data-popup-open]") : document.activeElement;
  menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  usePalette.setState(({ time }) => ({ open: true, time: time + 1 }));
}
