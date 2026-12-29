import { followFingers, type Asked } from "./fingers";
import { clickScale, moveBy, wheelScale, WHOLE, zoomTo, type Point, type View } from "./zoom";

/** How far a press may go and still be a click. */
const STILL = 3;
const KEY_STEP = 1.5;
const KEY_MOVE = 80;
const ARROWS: Record<string, Point> = { ArrowLeft: { x: KEY_MOVE, y: 0 }, ArrowRight: { x: -KEY_MOVE, y: 0 }, ArrowUp: { x: 0, y: KEY_MOVE }, ArrowDown: { x: 0, y: -KEY_MOVE } };

export type Hands = {
  /** Another picture is in the middle, or none yet: it starts whole. */
  take: (hold: HTMLElement | null) => void;
  /** Whether a key was for this. */
  key: (key: string) => boolean;
  stop: () => void;
};

/**
 * Zooms and moves the picture that is in the middle of `stage`. All of it is here and not in React: it changes on every frame. A click eases, and what
 * follows the hand does not. `say`: it is whole again, or no longer is. A mouse is heard here, and fingers in fingers.ts.
 */
export function takeInHand(stage: HTMLElement, reel: HTMLElement, say: (zoomed: boolean) => void, asked: Asked): Hands {
  let hold: HTMLElement | null = null;
  let view: View = WHOLE;
  let press: { id: number; from: Point; view: View; moved: boolean } | null = null;

  const size = () => ({ width: hold?.offsetWidth ?? 0, height: hold?.offsetHeight ?? 0 });
  const own = () => (hold && Number(hold.dataset.width) / hold.offsetWidth) || 1;
  const show = (next: View, eased: boolean) => {
    if (next.scale > 1 !== view.scale > 1) say(next.scale > 1);
    view = next;
    if (!hold) return;
    hold.toggleAttribute("data-eased", eased);
    hold.style.transform = next === WHOLE ? "" : `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    // Up close a pixel is a square, as in an icon that is looked at.
    hold.toggleAttribute("data-pixels", next.scale / own() >= 4);
  };
  const fromMiddle = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
    const { left, top, width, height } = stage.getBoundingClientRect();
    return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
  };

  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    if (!hold) return;
    if (event.ctrlKey || event.metaKey) show(zoomTo(view, wheelScale(view.scale, event.deltaY), fromMiddle(event), own()), false);
    else if (view.scale > 1) show(moveBy(view, { x: -event.deltaX, y: -event.deltaY }, size()), false);
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || event.pointerType === "touch" || !hold?.contains(event.target as Node)) return;
    hold.setPointerCapture(event.pointerId);
    press = { id: event.pointerId, from: { x: event.clientX, y: event.clientY }, view, moved: false };
  };
  const move = (event: PointerEvent) => {
    if (press?.id !== event.pointerId) return;
    const by = { x: event.clientX - press.from.x, y: event.clientY - press.from.y };
    if (!press.moved && Math.hypot(by.x, by.y) <= STILL) return;
    press.moved = true;
    if (view.scale > 1) show(moveBy(press.view, by, size()), false);
  };
  const up = (event: PointerEvent) => {
    if (press?.id !== event.pointerId) return;
    if (!press.moved && event.type === "pointerup") show(view.scale > 1 ? WHOLE : zoomTo(view, clickScale(own()), fromMiddle(event), own()), true);
    press = null;
  };

  stage.addEventListener("wheel", wheel, { passive: false });
  stage.addEventListener("pointerdown", down);
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  const stopFingers = followFingers(stage, reel, { hold: () => hold, view: () => view, show, size, own, fromMiddle }, asked);
  return {
    take: (next) => {
      show(WHOLE, false);
      hold = next;
      show(WHOLE, false);
    },
    key: (key) => {
      if (!hold) return false;
      const arrow = ARROWS[key];
      if (arrow && view.scale > 1) show(moveBy(view, arrow, size()), true);
      else if (key === "+" || key === "=") show(zoomTo(view, view.scale * KEY_STEP, { x: 0, y: 0 }, own()), true);
      else if (key === "-" || key === "_") show(zoomTo(view, view.scale / KEY_STEP, { x: 0, y: 0 }, own()), true);
      else if (key === "0") show(WHOLE, true);
      else return false;
      return true;
    },
    stop: () => {
      stopFingers();
      stage.removeEventListener("wheel", wheel);
      stage.removeEventListener("pointerdown", down);
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerup", up);
      stage.removeEventListener("pointercancel", up);
    },
  };
}
