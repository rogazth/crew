/** Of LookCorner, and gone with it. */
const CORNER = "[data-look-corner]";

/** Whether that was done in the corner, or in the list it opens: what closes when something else is pressed or gets the keys does not for that. */
export function isInCorner({ target, relatedTarget }: { target: EventTarget | null; relatedTarget?: EventTarget | null }): boolean {
  const list = document.querySelector(`${CORNER} [aria-controls]`)?.getAttribute("aria-controls");
  return [target, relatedTarget].some((at) => at instanceof Element && (at.closest(CORNER) !== null || (list != null && document.getElementById(list)?.closest(".floats")?.contains(at))));
}
