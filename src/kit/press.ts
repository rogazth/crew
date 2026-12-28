/**
 * What a control does while it is held: it gives a little, an icon alone more than words. Without motion it is one step darker. Not one that
 * opens something, which is its answer, and is placed by where the button is. Tabs, rows and tiles do not: they are a surface, not a button.
 */
const HOLD = "transition-[background-color,color,opacity,scale] duration-120 ease-out motion-reduce:not-[[aria-haspopup]]:enabled:active:brightness-92";
export const PRESS = `${HOLD} motion-safe:not-[[aria-haspopup]]:enabled:active:scale-97`;
export const PRESS_ICON = `${HOLD} motion-safe:not-[[aria-haspopup]]:enabled:active:scale-94`;
