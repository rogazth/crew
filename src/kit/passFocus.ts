/** The button of the next line of a list, or of the one before. */
export function besideIt(button: HTMLElement): HTMLElement | null {
  const line = button.closest("[role=listitem]");
  return (line?.nextElementSibling ?? line?.previousElementSibling)?.querySelector("button") ?? null;
}

/** A line goes with the button that removes it, so the keys pass to the next line's, or to the one before. Whether there was one. */
export function passFocus(button: HTMLElement): boolean {
  const next = besideIt(button);
  next?.focus({ preventScroll: true });
  return next !== null;
}
