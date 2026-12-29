/** What a finger can press. A field is written in, and a tab strip or a slider say themselves what is done with them. */
const PRESSED = 'button, a[href], label, summary, [data-press], [role="button"], [role="link"], [role="option"], [role="tab"], [role="treeitem"], [role^="menuitem"]';
const FIELD = 'input:not([type="checkbox"], [type="radio"]), textarea, [contenteditable="true"]';
/** A finger that moved more than this scrolls. */
const STILL = 8;
/** Over something that scrolls, a finger that starts to is not seen to press. */
const WAIT_MS = 45;
/** A tap is over before it is seen: its light stays this long. */
const SEEN_MS = 130;

const isOver = (one: Element) => {
  for (let up: Element | null = one; up; up = up.parentElement) if (up.scrollHeight > up.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(up).overflowY)) return true;
  return false;
};

/** What lights for a finger on `target`: with the button that is most of a row, the row. */
function pressedAt(target: EventTarget | null): Element[] {
  if (!(target instanceof Element) || target.closest(FIELD)) return [];
  const one = target.closest(PRESSED);
  if (!one || one.matches(':disabled, [aria-disabled="true"], [data-disabled]')) return [];
  const row = one.parentElement?.closest("[data-press]");
  return row && one.clientWidth > row.clientWidth / 2 ? [one, row] : [one];
}

/**
 * `data-held` is on what a finger presses, while it does. The CSS says no more of it: what a thing does under a mouse it does here under the finger
 * (dev/hover.ts), at once, and never as it scrolls. `:active` waits for the system to be sure it is a tap.
 */
export function startPress() {
  let held: Element[] = [];
  let waits: Element[] = [];
  let since = 0;
  let timer = 0;
  let from = { x: 0, y: 0 };
  const drop = () => {
    clearTimeout(timer);
    for (const one of held) one.removeAttribute("data-held");
    held = [];
    waits = [];
  };
  const hold = () => {
    clearTimeout(timer);
    held = waits;
    waits = [];
    since = performance.now();
    for (const one of held) one.setAttribute("data-held", "");
  };
  addEventListener("touchstart", ({ target, touches }) => {
    drop();
    if (touches.length > 1) return;
    waits = pressedAt(target);
    if (!waits.length) return;
    from = { x: touches[0]!.clientX, y: touches[0]!.clientY };
    if (isOver(waits[0]!)) timer = window.setTimeout(hold, WAIT_MS);
    else hold();
  }, { capture: true, passive: true });
  addEventListener("touchmove", ({ touches }) => {
    if ((held.length || waits.length) && Math.hypot(touches[0]!.clientX - from.x, touches[0]!.clientY - from.y) > STILL) drop();
  }, { capture: true, passive: true });
  addEventListener("touchcancel", drop, { capture: true, passive: true });
  addEventListener("touchend", () => {
    if (waits.length) hold();
    if (held.length) timer = window.setTimeout(drop, Math.max(0, SEEN_MS - (performance.now() - since)));
  }, { capture: true, passive: true });
}
