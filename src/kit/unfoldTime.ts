/** How long what unfolds takes: short, and the same going as coming. */
export const MS = 180;

/** How long to wait for it to end before it is taken as ended: with the motion turned down nothing moves, so no wait. */
export const waitsFor = (reduced: boolean): number => (reduced ? 0 : MS + 60);
