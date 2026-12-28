/** Under these widths a side has no room of its own and opens over the window (shell.css has the same numbers). */
export const NARROW = "(max-width: 759px)";
export const TIGHT = "(max-width: 1079px)";
/** A phone, either way up: used with the thumb, and too small for a side beside the middle. */
export const PHONE = "(pointer: coarse) and (max-width: 759px), (pointer: coarse) and (max-height: 500px)";

/** What is used with a finger, of any size: a tablet too. */
export const TOUCH = "(pointer: coarse)";

/** A real mouse. Nothing comes of the pointer being over something without one: a finger stays "over" what it tapped. The CSS has the same
 *  rule, for every `:hover` (dev/hover.ts). */
export const MOUSE = "(hover: hover) and (pointer: fine)";
/** For what a pointer event lights, opens or shows as it goes over. */
export const byMouse = (event: { pointerType: string }) => event.pointerType === "mouse";

export const matches = (query: string): boolean => window.matchMedia(query).matches;

/** Hears when it starts or stops being true. The answer stops it. */
export function onMedia(query: string, changed: () => void): () => void {
  const media = window.matchMedia(query);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}
