import { calm } from "./grow";
import { letGo } from "./letGo";
import { clickScale, give, lowered, pinch, pulled, WHOLE, within, zoomTo, type Point, type Size, type View } from "./zoom";

/** Between a picture and the one beside it (viewer.css has the same). */
const GAP = 24;
/** A finger that moved more than this is not tapping. */
const STILL = 8;
/** One more tap within this, and near it, is a double one. */
const TWICE_MS = 260;
const NEAR = 40;
/** A finger that was still for this long before it left threw nothing. */
const RESTED = 80;
/** For how long a picture up close goes on, in ms. */
const GOES_ON = 140;

/** The picture in the middle, as the hands have it (hands.ts). */
export type Held = {
  hold: () => HTMLElement | null;
  view: () => View;
  show: (view: View, eased: boolean) => void;
  size: () => Size;
  own: () => number;
  fromMiddle: (at: { clientX: number; clientY: number }) => Point;
};

/** What fingers ask for. */
export type Asked = {
  /** The pictures there are beside this one. */
  beside: () => { before: boolean; after: boolean };
  /** The other one is in the middle by the time it answers. */
  go: (by: 1 | -1) => void;
  leave: () => void;
  tap: () => void;
  /** It left its place, or is back in it. */
  lift: (up: boolean) => void;
};

/**
 * The gestures of a phone's own pictures: aside to the next one, down to close, two fingers to zoom, and one to move it up close. All of it is outside of
 * React, as it changes on every frame. `reel`: what has the picture and the ones beside it.
 */
export function followFingers(stage: HTMLElement, reel: HTMLElement, held: Held, asked: Asked): () => void {
  const viewer = stage.parentElement!;
  const fingers = new Map<number, Point>();
  /** What they are at. `over`: nothing more, until they are all gone. */
  let doing: "aside" | "down" | "move" | "pinch" | "over" | null = null;
  /** How all was when the last finger came or went. */
  let from = { at: WHOLE as Point, apart: 0, view: WHOLE, reel: 0 };
  let at: Point = WHOLE;
  /** Where they were of late. */
  let trail: { when: number; at: Point }[] = [];
  let tapped: { at: Point; timer: number } | null = null;
  let down = 0;
  let landing = 0;
  let done = false;

  const stageSize = (): Size => ({ width: stage.clientWidth, height: stage.clientHeight });
  const reelAt = () => new DOMMatrix(getComputedStyle(reel).transform).e;
  const slide = (x: number, eased: boolean) => {
    reel.toggleAttribute("data-eased", eased && !calm());
    reel.style.transform = x === 0 ? "" : `translateX(${x}px)`;
  };
  const show = (view: View, eased: boolean) => held.show(view, eased && !calm());
  const ground = (there: number, eased: boolean) => {
    viewer.toggleAttribute("data-held", !eased);
    viewer.style.setProperty("--there", String(there));
  };

  /** Where it is now is where it stays, for the finger to take it from there. */
  const seize = () => {
    const hold = held.hold();
    // On its way here from the page: it is here.
    hold?.getAnimations().forEach((one) => !(one instanceof CSSTransition) && one.finish());
    if (hold?.hasAttribute("data-eased") && held.view().scale > 1) {
      const { a: scale, e: x, f: y } = new DOMMatrix(getComputedStyle(hold).transform);
      show(scale > 1 ? { scale, x, y } : WHOLE, false);
    }
    const x = reelAt();
    slide(x, false);
    if (Math.abs(x) > 1) doing = "aside";
  };
  const middle = (): Point => {
    const all = [...fingers.values()];
    return { x: all.reduce((sum, { x }) => sum + x, 0) / all.length, y: all.reduce((sum, { y }) => sum + y, 0) / all.length };
  };
  const apart = () => {
    const [one, other] = [...fingers.values()];
    return one && other ? Math.max(1, Math.hypot(one.x - other.x, one.y - other.y)) : 0;
  };
  const begin = () => {
    at = middle();
    from = { at, apart: apart(), view: held.view(), reel: doing === "aside" ? reelAt() : 0 };
    trail = [];
  };
  const speed = (when: number): Point => {
    const [first, last] = [trail[0], trail.at(-1)];
    if (!first || !last || last.when === first.when || when - last.when > RESTED) return { x: 0, y: 0 };
    const ms = last.when - first.when;
    return { x: (last.at.x - first.at.x) / ms, y: (last.at.y - first.at.y) / ms };
  };

  const back = () => {
    if (doing === "aside") slide(0, true);
    if (doing !== "down") return;
    show(WHOLE, true);
    ground(1, true);
    landing = window.setTimeout(() => asked.lift(false), calm() ? 0 : 240);
  };
  /** The other one is the one in the middle from here on, so a finger can take it while it is still coming. */
  const pass = (by: 1 | -1) => {
    const x = reelAt();
    asked.go(by);
    slide(x + by * (stage.clientWidth + GAP), false);
    reel.getBoundingClientRect();
    slide(0, true);
  };
  const tap = (to: Point) => {
    if (tapped && Math.hypot(to.x - tapped.at.x, to.y - tapped.at.y) < NEAR) {
      clearTimeout(tapped.timer);
      tapped = null;
      if (held.hold()) show(held.view().scale > 1 ? WHOLE : within(zoomTo(WHOLE, clickScale(held.own()), to, held.own()), held.size(), stageSize()), true);
      return;
    }
    clearTimeout(tapped?.timer);
    const timer = window.setTimeout(() => {
      tapped = null;
      asked.tap();
    }, TWICE_MS);
    tapped = { at: to, timer };
  };

  const came = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || done) return;
    // What is under it may be another by the time it goes.
    stage.setPointerCapture(event.pointerId);
    if (fingers.size === 0) {
      doing = null;
      down = event.timeStamp;
      seize();
    }
    fingers.set(event.pointerId, held.fromMiddle(event));
    if (fingers.size > 1 && doing !== "over") {
      if (doing === "aside" || doing === "down") back();
      doing = held.hold() ? "pinch" : "over";
    }
    begin();
  };
  const moved = (event: PointerEvent) => {
    if (!fingers.has(event.pointerId) || done) return;
    fingers.set(event.pointerId, held.fromMiddle(event));
    at = middle();
    let by = { x: at.x - from.at.x, y: at.y - from.at.y };
    if (doing === null) {
      if (Math.hypot(by.x, by.y) <= STILL) return;
      doing = held.view().scale > 1 ? "move" : Math.abs(by.x) > Math.abs(by.y) ? "aside" : "down";
      if (doing === "down") {
        clearTimeout(landing);
        asked.lift(true);
      }
      // From here, so it does not start with a jump.
      begin();
      by = { x: 0, y: 0 };
    }
    trail = [...trail.filter(({ when }) => event.timeStamp - when <= RESTED), { when: event.timeStamp, at }];
    const size = stageSize();
    if (doing === "aside") {
      const { before, after } = asked.beside();
      const x = from.reel + by.x;
      slide((x > 0 ? before : after) ? x : give(x, size.width), false);
    } else if (doing === "down") {
      const { view, there } = lowered(from.at, by, size);
      show(view, false);
      ground(there, false);
    } else if (doing === "move") show(pulled({ ...from.view, x: from.view.x + by.x, y: from.view.y + by.y }, held.size(), size), false);
    else if (doing === "pinch") show(pinch(from.view, from.at, at, apart() / from.apart, held.own()), false);
  };
  const left = (event: PointerEvent) => {
    if (!fingers.delete(event.pointerId) || done) return;
    const lost = event.type === "pointercancel";
    if (doing === "pinch") {
      // No closer than it goes, and no smaller than whole.
      const rest = within(zoomTo(held.view(), held.view().scale, at, held.own()), held.size(), stageSize());
      show(rest, true);
      doing = fingers.size === 1 && rest.scale > 1 ? "move" : "over";
    } else if (fingers.size === 0) {
      const thrown = lost ? { x: 0, y: 0 } : speed(event.timeStamp);
      if (doing === null) {
        if (!lost && event.timeStamp - down < 400) tap(at);
      } else if (doing === "move") {
        const { scale, x, y } = held.view();
        show(within({ scale, x: x + thrown.x * GOES_ON, y: y + thrown.y * GOES_ON }, held.size(), stageSize()), true);
      } else if (doing !== "over") {
        const by = { x: at.x - from.at.x + from.reel, y: at.y - from.at.y };
        const to = lost ? "back" : letGo({ way: doing, by, from: from.reel, speed: thrown, stage: stageSize(), ...asked.beside() });
        if (to === "back") back();
        else if (to === "close") {
          done = true;
          viewer.removeAttribute("data-held");
          asked.leave();
        } else pass(to === "next" ? 1 : -1);
      }
    }
    if (fingers.size > 0) begin();
  };
  /** A finger that stayed asked for its menu. */
  const menu = () => fingers.size > 0 && doing === null && void (doing = "over");
  // What they do is done here: no click comes of it, nor a scroll of the browser's. One that was thrown would go on for Chrome, and the next tap only stop it.
  const ours = (event: TouchEvent) => event.cancelable && event.preventDefault();

  stage.addEventListener("pointerdown", came);
  stage.addEventListener("pointermove", moved);
  stage.addEventListener("pointerup", left);
  stage.addEventListener("pointercancel", left);
  stage.addEventListener("contextmenu", menu);
  stage.addEventListener("touchmove", ours, { passive: false });
  stage.addEventListener("touchend", ours, { passive: false });
  return () => {
    clearTimeout(tapped?.timer);
    clearTimeout(landing);
    asked.lift(false);
    stage.removeEventListener("pointerdown", came);
    stage.removeEventListener("pointermove", moved);
    stage.removeEventListener("pointerup", left);
    stage.removeEventListener("pointercancel", left);
    stage.removeEventListener("contextmenu", menu);
    stage.removeEventListener("touchmove", ours);
    stage.removeEventListener("touchend", ours);
  };
}
