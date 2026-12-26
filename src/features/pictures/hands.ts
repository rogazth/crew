import { clickScale, moveBy, wheelScale, WHOLE, zoomTo, type Point, type View } from "./zoom";

/** How far a press may go and still be a click. */
const STILL = 3;
const KEY_STEP = 1.5;
const KEY_MOVE = 80;
const ARROWS: Record<string, Point> = { ArrowLeft: { x: KEY_MOVE, y: 0 }, ArrowRight: { x: -KEY_MOVE, y: 0 }, ArrowUp: { x: 0, y: KEY_MOVE }, ArrowDown: { x: 0, y: -KEY_MOVE } };

export type Hands = {
  /** Another picture: it starts whole. */
  start: () => void;
  /** Whether a key was for this. */
  key: (key: string) => boolean;
  stop: () => void;
};

/**
 * Zooms and moves the picture `hold` has, in the middle of what it is in. All of it is here and not in React: it changes on every frame. A click eases,
 * and what follows the hand does not. `say`: it is whole again, or no longer is.
 */
export function takeInHand(hold: HTMLElement, say: (zoomed: boolean) => void): Hands {
  const stage = hold.parentElement!;
  let view: View = WHOLE;
  let press: { id: number; from: Point; view: View; moved: boolean } | null = null;

  const size = () => ({ width: hold.offsetWidth, height: hold.offsetHeight });
  const own = () => Number(hold.dataset.width) / hold.offsetWidth || 1;
  const show = (next: View, eased: boolean) => {
    if (next.scale > 1 !== view.scale > 1) say(next.scale > 1);
    view = next;
    hold.toggleAttribute("data-eased", eased);
    hold.style.transform = next === WHOLE ? "" : `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    // Up close a pixel is a square, as in an icon that is looked at.
    hold.toggleAttribute("data-pixels", next.scale / own() >= 4);
  };
  const fromMiddle = ({ clientX, clientY }: MouseEvent): Point => {
    const { left, top, width, height } = stage.getBoundingClientRect();
    return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
  };

  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) show(zoomTo(view, wheelScale(view.scale, event.deltaY), fromMiddle(event), own()), false);
    else if (view.scale > 1) show(moveBy(view, { x: -event.deltaX, y: -event.deltaY }, size()), false);
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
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
  hold.addEventListener("pointerdown", down);
  hold.addEventListener("pointermove", move);
  hold.addEventListener("pointerup", up);
  hold.addEventListener("pointercancel", up);
  return {
    start: () => show(WHOLE, false),
    key: (key) => {
      const arrow = ARROWS[key];
      if (arrow && view.scale > 1) show(moveBy(view, arrow, size()), true);
      else if (key === "+" || key === "=") show(zoomTo(view, view.scale * KEY_STEP, { x: 0, y: 0 }, own()), true);
      else if (key === "-" || key === "_") show(zoomTo(view, view.scale / KEY_STEP, { x: 0, y: 0 }, own()), true);
      else if (key === "0") show(WHOLE, true);
      else return false;
      return true;
    },
    stop: () => {
      stage.removeEventListener("wheel", wheel);
      hold.removeEventListener("pointerdown", down);
      hold.removeEventListener("pointermove", move);
      hold.removeEventListener("pointerup", up);
      hold.removeEventListener("pointercancel", up);
    },
  };
}
