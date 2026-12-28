import { togglePanel } from "../state/frame";
import { matches, TIGHT } from "../state/media";

/** Held this near the window's right edge for this long, what is carried opens the right side. */
const DOOR = 48;
const DOOR_MS = 350;

/** The way into a right side that is closed, for something that is being carried. */
export function rightDoor(win: HTMLElement) {
  let waits: ReturnType<typeof setTimeout> | undefined;
  let opened = false;
  const leave = () => {
    clearTimeout(waits);
    waits = undefined;
  };
  return {
    /** Where the pointer is; null when it is carried past the window. */
    at: (x: number | null) => {
      if (x === null || win.dataset.panel !== "off" || x <= win.clientWidth - DOOR) return leave();
      waits ??= setTimeout(() => {
        opened = true;
        togglePanel(matches(TIGHT));
      }, DOOR_MS);
    },
    /** It was let go, or given up. Opened only to get there, the side closes again when nothing was left in it. */
    shut: (used: boolean) => {
      leave();
      if (opened && !used) togglePanel(matches(TIGHT));
    },
  };
}
