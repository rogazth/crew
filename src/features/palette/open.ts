import { usePalette } from "../../state/palette";

/** Where the keys were when it opened: the field takes them as soon as it is there, and then nobody knows. */
let from: Element | null = null;
/** That, or false when they were nowhere, or it is gone. */
export const keysCameFrom = () => from instanceof HTMLElement && from !== document.body && from.isConnected && from;

/** Opens the palette. A menu that is open would stay over it, and it closes with its own key. */
export function openPalette() {
  const menu = document.querySelector("[role=menu][data-open]");
  from = menu ? document.querySelector("[aria-haspopup=menu][data-popup-open]") : document.activeElement;
  menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  usePalette.setState(({ time }) => ({ open: true, time: time + 1 }));
}
