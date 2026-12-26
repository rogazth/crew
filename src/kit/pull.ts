import type { PointerEvent as Press } from "react";

/** How far the pointer goes before a press is a drag, not a click. */
const PULL = 5;

/** What a drag carries. */
export type Held = {
  to: (x: number, y: number) => void;
  /** It ended: dropped where it is, or, given up, back where it was. */
  land: (drop: boolean) => void;
};

/**
 * A press on `element` that may become a drag, on its `onPointerDown`: once the pointer goes far enough `lift` picks it up, and what it
 * answers follows the pointer until it is let go. Escape gives it up, and so does `lost`. The click a release makes is not one.
 */
export function pull(press: Press<HTMLElement>, element: HTMLElement, lift: (lost: () => void) => Held) {
  // With Control, a Mac makes it a right click.
  if (press.button !== 0 || press.ctrlKey) return;
  const from = { x: press.clientX, y: press.clientY };
  const heard = new AbortController();
  const listen = { signal: heard.signal, capture: true };
  let held: Held | undefined;

  const end = (drop: boolean, released = true) => {
    heard.abort();
    if (!held) return;
    held.land(drop);
    if (released) return eatClick();
    // Given up with the button still down: the click comes when it is let go.
    eatClick(new Promise((up) => ["pointerup", "pointercancel"].forEach((event) => window.addEventListener(event, up, { capture: true, once: true }))));
  };

  window.addEventListener(
    "pointermove",
    (move) => {
      if (!held) {
        if (Math.hypot(move.clientX - from.x, move.clientY - from.y) < PULL || !element.isConnected) return;
        element.setPointerCapture(move.pointerId);
        held = lift(() => end(false, false));
      }
      held.to(move.clientX, move.clientY);
    },
    listen,
  );
  window.addEventListener("pointerup", (up) => (held?.to(up.clientX, up.clientY), end(true)), listen);
  window.addEventListener("pointercancel", () => end(false), listen);
  window.addEventListener("dragstart", (drag) => drag.preventDefault(), listen);
  window.addEventListener("selectstart", (select) => select.preventDefault(), listen);
  window.addEventListener(
    "keydown",
    (key) => {
      if (key.key !== "Escape" || !held) return;
      key.preventDefault();
      key.stopPropagation();
      end(false, false);
    },
    listen,
  );
}

/** The click that comes with the release goes to nobody. */
function eatClick(release: Promise<unknown> = Promise.resolve()) {
  const eat = (click: Event) => {
    click.preventDefault();
    click.stopPropagation();
  };
  window.addEventListener("click", eat, true);
  void release.then(() => setTimeout(() => window.removeEventListener("click", eat, true)));
}
