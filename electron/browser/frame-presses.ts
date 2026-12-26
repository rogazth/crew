/** What the listener reads off an event: the DOM's, or a test's stand-in. */
type Press = { type: string; preventDefault(): void; stopImmediatePropagation(): void };
type Target = { addEventListener(type: string, listener: (event: Press) => void, capture: boolean): void };

/** All that one press is made of, from its first. */
const PRESS = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "dblclick", "contextmenu"];

/**
 * An agent presses at a place of the page, and what is there may be a frame of another site, put under it on purpose. In a frame whose site
 * it has no leave for the press does nothing. Runs in that frame's own preload, out of reach of the page around it.
 */
export function keepPresses(frame: Target, isKept: () => boolean): void {
  let kept = false;
  for (const type of PRESS)
    frame.addEventListener(
      type,
      (event) => {
        if (type === PRESS[0]) kept = isKept();
        if (!kept) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
}
