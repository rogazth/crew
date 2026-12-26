import { useTabs, type TabSide } from "./tabs";

const TYPES = "input, textarea, [contenteditable]";

/** Whether a page that comes on screen takes the keys: on the side the person is on, unless they are typing somewhere or going along the tabs with the arrows. */
export function takesKeys(side: TabSide | undefined): boolean {
  if (side !== useTabs.getState().side) return false;
  const at = document.activeElement;
  return !at?.checkVisibility() || !at.matches(`${TYPES}, [role=tab]:focus-visible`);
}
