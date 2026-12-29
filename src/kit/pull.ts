/** How far the pointer goes before a press is a drag, not a click. */
const PULL = 5;

/** What there is to know of a press, React's or the page's own. */
type Press = Pick<PointerEvent, "button" | "ctrlKey" | "clientX" | "clientY" | "pointerType" | "pointerId" | "isPrimary">;

/** What a drag carries. */
export type Held = {
  to: (x: number, y: number) => void;
  /** It ended: dropped where it is, or, given up, back where it was. */
  land: (drop: boolean) => void;
};

/** A finger on a phone has stayed on something (shell/phone/touches.ts). Whoever prevents it takes the finger; `detail` asks for the menu it was going to open. */
export type LongPress = CustomEvent<() => void>;
export const LONG_PRESS = "longpress";
/** What a finger lifted moves this much before it is a drag, and no longer asks for a menu. */
const STILL = 8;

let lifted = false;
/**
 * The ref of what has things a finger can lift: while it has one, it does not scroll. It listens from before there is a finger, as Safari
 * hears nobody who comes later, and only there, as every scroll that starts on it asks first.
 */
export function liftable(element: HTMLElement | null) {
  if (!element) return;
  const stay = (move: TouchEvent) => {
    if (lifted && move.cancelable) move.preventDefault();
  };
  element.addEventListener("touchmove", stay, { passive: false });
  return () => element.removeEventListener("touchmove", stay);
}

/**
 * A press on `element` that may become a drag, on its `onPointerDown`: once the pointer goes far enough `lift` picks it up, and what it
 * answers follows the pointer until it is let go. Escape gives it up, and so does `lost`. The click a release makes is not one.
 * `byLongPress`: on a phone a finger that stays lifts it, inside a `liftable`. Let go without moving, it asks for the menu.
 * `handed`: the system carries it from here. The page hears of no release then: the next one is of another press, whose click is its own.
 */
export function pull(press: Press, element: HTMLElement, lift: (lost: () => void, handed: () => void) => Held, byLongPress = false) {
  // With Control, a Mac makes it a right click.
  if (press.button !== 0 || press.ctrlKey) return;
  // On a phone a finger that moves is scrolling.
  const finger = press.pointerType === "touch" && document.documentElement.hasAttribute("data-phone");
  if (finger && !(byLongPress && press.isPrimary)) return;
  let from = { x: press.clientX, y: press.clientY };
  const heard = new AbortController();
  const listen = { signal: heard.signal, capture: true };
  let held: Held | undefined;
  /** Opens its menu, while a finger that lifted it has not moved. */
  let ask: (() => void) | undefined;

  const end = (drop: boolean, released = true) => {
    heard.abort();
    if (!held) return;
    held.land(drop && !ask);
    if (drop) ask?.();
    if (released) return eatClick();
    // Given up with the button still down: the click comes when it is let go.
    eatClick(new Promise((up) => ["pointerup", "pointercancel"].forEach((event) => window.addEventListener(event, up, { capture: true, once: true }))));
  };

  const handed = () => {
    heard.abort();
    held?.land(false);
    // As when the browser starts a drag of its own: whoever waits for the release hears that there will be none.
    window.dispatchEvent(new PointerEvent("pointercancel"));
  };

  window.addEventListener(
    "pointermove",
    (move) => {
      if (finger) {
        if (!held) from = { x: move.clientX, y: move.clientY };
        else if (Math.hypot(move.clientX - from.x, move.clientY - from.y) > STILL) ask = undefined;
      } else if (!held) {
        if (Math.hypot(move.clientX - from.x, move.clientY - from.y) < PULL || !element.isConnected) return;
        element.setPointerCapture(move.pointerId);
        held = lift(() => end(false, false), handed);
      }
      held?.to(move.clientX, move.clientY);
    },
    listen,
  );
  if (finger) byFinger();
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

  function byFinger() {
    element.addEventListener(
      LONG_PRESS,
      (event) => {
        if (held) return;
        event.preventDefault();
        ask = (event as LongPress).detail;
        lifted = true;
        for (const off of ["pointerup", "pointercancel"]) window.addEventListener(off, () => (lifted = false), { once: true });
        navigator.vibrate?.(10);
        held = lift(() => end(false, false), handed);
        held.to(from.x, from.y);
      },
      listen,
    );
    // Another finger, or another app in front.
    window.addEventListener("pointerdown", () => end(false, false), listen);
    document.addEventListener("visibilitychange", () => end(false, false), listen);
    // The system's own long press comes a moment after this one.
    window.addEventListener(
      "contextmenu",
      (menu) => {
        if (!held || !menu.isTrusted) return;
        menu.preventDefault();
        menu.stopPropagation();
      },
      listen,
    );
  }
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
