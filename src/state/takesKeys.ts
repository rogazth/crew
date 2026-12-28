import { useTabs, type TabSide } from "./tabs";

const TYPES = "input, textarea, [contenteditable]";

/** What had the keys when its tab was left, and has them again. */
let given: Element | null = null;

/** Whether a page that comes on screen takes the keys: on the side the person is on, unless they are typing somewhere, or going along the tabs with the arrows, or they are back where they were in that page. */
export function takesKeys(side: TabSide | undefined): boolean {
  if (side !== useTabs.getState().side) return false;
  const at = document.activeElement;
  return !at?.checkVisibility() || (at !== given && !at.matches(`${TYPES}, [role=tab]:focus-visible`));
}

/** What would have them, but for what is over the page: the palette, that it was gone to from. */
let owed: { side: TabSide; element: HTMLElement } | null = null;

/** Gives the keys back to what had them in a page that is come back to, if something did. One that comes may have taken them for what is first in it: that was for want of this. */
export function giveBack(side: TabSide, page: Element, element: HTMLElement | undefined) {
  if (side !== useTabs.getState().side) return;
  owed = null;
  if (!element) return;
  if (document.activeElement?.closest("[role=dialog]")) owed = { side, element };
  else if (page.contains(document.activeElement) || takesKeys(side)) give(element);
}
function give(element: HTMLElement) {
  element.focus({ preventScroll: true });
  given = document.activeElement;
}

/** What was over the page has closed. */
export function giveOwed() {
  const { activeElement: at, body } = document;
  if (owed?.element.isConnected && owed.side === useTabs.getState().side && (at === body || at?.closest("[role=dialog]"))) give(owed.element);
  owed = null;
}
