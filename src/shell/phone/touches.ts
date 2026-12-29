import { matches, PHONE } from "../../lib/media";
import { LONG_PRESS } from "../../kit/pull";
import { startPress } from "./press";

/** A finger that moved more than this scrolls. */
const STILL = 8;
/** A finger that stays this long lifts what is under it (kit/pull.ts), or asks for its menu. Base UI waits for 500 ms, and does not say what for. */
const LONG_MS = 450;
const SAID = ".talk-text, .talk-bubble";

/** An iPhone never says `contextmenu`, which is where each menu learns what it was asked for. */
function startLongPress() {
  let timer = 0;
  let from = { x: 0, y: 0 };
  let asked = false;
  const stop = () => clearTimeout(timer);
  addEventListener("touchstart", ({ target, touches }) => {
    stop();
    if (touches.length > 1) return;
    asked = false;
    if (!matches(PHONE) || !(target instanceof Element) || target.closest("input, textarea, [contenteditable]")) return;
    const { clientX, clientY } = touches[0]!;
    from = { x: clientX, y: clientY };
    timer = window.setTimeout(() => {
      const ask = () => !target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY }));
      asked = !target.dispatchEvent(new CustomEvent(LONG_PRESS, { bubbles: true, cancelable: true, detail: ask })) || ask();
      if (asked) target.dispatchEvent(new Event("touchcancel", { bubbles: true }));
    }, LONG_MS);
    // Before what is under it, which keeps it for itself.
  }, { capture: true, passive: true });
  addEventListener("touchmove", ({ touches }) => Math.hypot(touches[0]!.clientX - from.x, touches[0]!.clientY - from.y) > STILL && stop(), { capture: true, passive: true });
  addEventListener("touchcancel", stop, { capture: true, passive: true });
  // The finger that asked is not a tap on what it lets go of.
  addEventListener("touchend", (event) => {
    stop();
    if (asked && event.cancelable) event.preventDefault();
  }, { capture: true, passive: false });
}

/** Safari zooms a page whatever its viewport says, and asks here first. Only it has these. */
function startNoZoom() {
  const never = (event: Event) => matches(PHONE) && event.preventDefault();
  for (const name of ["gesturestart", "gesturechange"]) document.addEventListener(name, never, { passive: false });
}

export function startTouches() {
  startPress();
  startNoZoom();
  startLongPress();
  startSaid();
  startLettingGo();
}

/** The keyboard goes as a finger that takes the talk down gets to the composer, as in the phone's own messages. */
function startLettingGo() {
  let foot: Element | null = null;
  addEventListener("touchstart", ({ target, touches }) => {
    const talk = touches.length === 1 && document.documentElement.dataset.keyboard === "win" && target instanceof Element && target.closest(".talk-view");
    foot = talk ? talk.closest(".chat")!.querySelector(".chat-foot") : null;
  }, { capture: true, passive: true });
  addEventListener("touchmove", ({ touches }) => {
    if (!foot || touches[0]!.clientY < foot.getBoundingClientRect().top) return;
    foot = null;
    (document.activeElement as HTMLElement | null)?.blur();
  }, { capture: true, passive: true });
}

/** What was said says when, and has its Copy, as it is tapped: there is no pointer to go over it. Another tap anywhere puts them away. */
function startSaid() {
  let from: { x: number; y: number; said: Element | null } = { x: 0, y: 0, said: null };
  const saidAt = (target: EventTarget | null) => (target instanceof Element ? target.closest(SAID) : null);
  addEventListener("pointerdown", ({ target, clientX: x, clientY: y }) => (from = { x, y, said: saidAt(target) }), { capture: true, passive: true });
  addEventListener("pointerup", ({ target, clientX, clientY }) => {
    if (!matches(PHONE) || !(target instanceof Element) || target.closest(".talk-actions")) return;
    if (Math.hypot(clientX - from.x, clientY - from.y) > STILL) return;
    // The tap that opened the chat may end over it.
    const said = saidAt(target) === from.said ? from.said : null;
    const before = document.querySelectorAll("[data-touched]");
    before.forEach((one) => one.removeAttribute("data-touched"));
    if (!said || [...before].includes(said) || target.closest("a, button, [role='link'], [role='button']")) return;
    if (getSelection()?.isCollapsed !== false) said.setAttribute("data-touched", "");
  });
}
