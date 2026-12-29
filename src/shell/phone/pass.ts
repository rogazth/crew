import { useSettings } from "../../state/settings";
import { moves } from "../../lib/windowMoves";
import { blank, copyOf, putIn, type Copy } from "./copies";
import { PACE, paceOf, placed, type Pace } from "./carry";
import { screenMoves } from "./pace";
import type { Screen } from "./stack";

/* One screen goes over another, from the right, and the one under gives a little and darkens; back, the other way round. Only where they are drawn
   changes, and how dark one is, which the phone does by itself at its own pace: nothing is laid out for it. */

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The list and the settings' own are the two sides of the sidebar. */
const isSide = (screen: Screen) => screen.on === "list" || (screen.on === "settings" && screen.section === null);

/** Where a screen of its kind is drawn. */
function faceOf(screen: Screen): HTMLElement | null {
  const name = isSide(screen) ? `.win-turn > :nth-child(${screen.on === "list" ? 1 : 2})` : screen.on === "settings" ? ".win-settings" : ".win-main";
  return document.querySelector<HTMLElement>(name);
}

/** Whether both are drawn in the same place, or the one that goes is taken from the page as it does: then what is left of it is a copy. */
const isLost = (from: Screen, to: Screen) => !isSide(from) && (from.on === "settings" || to.on !== "settings");

/** How the one in front looks, before `to` takes its place, if nothing else will tell. */
export function lookOf(from: Screen, to: Screen): Copy | null {
  const face = isLost(from, to) && !calm() ? faceOf(from) : null;
  return face && copyOf(face);
}

/** What is under `over` for going back to it: the screen itself where it is in the page still, or how it looked. */
export function under(screen: Screen, over: Screen, looked: Copy | undefined, isHere: () => boolean): HTMLElement | Copy {
  const there = isSide(screen)
    ? screen.on === "list" || (screen.on === "settings" && (screen.workspace === null) === (useSettings.getState().of === "app"))
    : screen.on === "page" && over.on === "settings" && isHere();
  return (there && faceOf(screen)) || looked || blank();
}

type Laid = {
  /** 0: the one over is in its place. 1: it is out of the window. */
  put(gone: number): void;
  go(to: 0 | 1, pace: Pace, then: () => void): void;
  /** What is left of its way is not seen, or hardly. */
  isNearly(): boolean;
  /** At its end already. */
  end(): void;
  clear(): void;
};
let laid: Laid | null = null;

/** Two screens, one over the other, wherever each is drawn. */
function lay(over: HTMLElement, below: HTMLElement | Copy): Laid {
  laid?.clear();
  const win = document.querySelector<HTMLElement>(".win")!;
  const copied = [over, below instanceof HTMLElement ? null : below.face].filter((one) => one?.dataset.copy !== undefined);
  if (!(below instanceof HTMLElement)) putIn(below, win);
  const faces = [over, below instanceof HTMLElement ? below : below.face];
  const both = faces.every((face) => face.parentElement?.className === "win-turn");
  const [top, low] = faces.map((face) => {
    const side = both ? null : face.closest<HTMLElement>(".win-side");
    if (side) face.dataset.shown = "";
    return side ?? face;
  }) as [HTMLElement, HTMLElement];
  top.dataset.pass = "over";
  low.dataset.pass = "under";
  const dim = document.createElement("div");
  dim.className = "phone-dim";
  low.append(dim);
  let runs: Animation[] = [];
  let was = 0;
  let done: (() => void) | null = null;
  let since = 0;
  let long = 0;
  const put = (gone: number) => {
    const moved = gone !== was;
    was = gone;
    const at = placed(gone);
    top.style.transform = at.over;
    low.style.transform = at.under;
    dim.style.opacity = at.dim;
    // The phone's page counts its frames while a screen moves (pace.ts). Anywhere else the call is nothing.
    if (moved) screenMoves();
  };
  const end = () => {
    const then = done;
    done = null;
    then?.();
  };
  const me: Laid = {
    put,
    go(to, pace, then) {
      const [a, b] = [placed(was), placed(to)];
      const timing = { ...pace, fill: "both" } as const;
      moves(pace.duration);
      since = performance.now();
      long = pace.duration;
      runs = [
        top.animate({ transform: [a.over, b.over] }, timing),
        low.animate({ transform: [a.under, b.under] }, timing),
        dim.animate({ opacity: [a.dim, b.dim] }, timing),
      ];
      done = then;
      runs[0]!.finished.then(end, () => {});
      screenMoves(runs[0]!.finished);
    },
    isNearly: () => done !== null && performance.now() - since > long * 0.55,
    end,
    clear() {
      if (laid === me) laid = null;
      done = null;
      for (const run of runs) run.cancel();
      for (const part of [top, low]) {
        part.style.transform = "";
        delete part.dataset.pass;
      }
      for (const face of faces) delete face.dataset.shown;
      dim.remove();
      for (const one of copied) one!.remove();
    },
  };
  return (laid = me);
}

/** What was under them is drawn by then. */
export function clearSoon() {
  const now = laid;
  if (now) requestAnimationFrame(() => requestAnimationFrame(() => laid === now && now.clear()));
}
export const clearNow = () => laid?.clear();

/** One that is almost in its place is, for the finger that is there already. */
export const hurry = () => void (laid?.isNearly() && laid.end());

/** What is on screen already comes over what was, or goes from over it. `isDrawn`: it is in the page, and not only said to be. */
export function pass(from: Screen, to: Screen, way: "on" | "back", looked: Copy | null, isDrawn: boolean) {
  if (calm()) return;
  const start = () => {
    const [came, left] = [faceOf(to), looked ?? faceOf(from)];
    if (!came || !left || came === left) return;
    if (way === "on") {
      const now = lay(came, left);
      now.put(1);
      return now.go(0, PACE, now.clear);
    }
    if (!(left instanceof HTMLElement)) putIn(left, document.querySelector(".win")!);
    const now = lay(left instanceof HTMLElement ? left : left.face, came);
    now.put(0);
    now.go(1, PACE, now.clear);
  };
  if (isDrawn) start();
  else requestAnimationFrame(start);
}

export type Carried = {
  /** After the finger, `far` px from its place. */
  to(far: number): void;
  /** `goes`: out, and `then` once it is. Or back to its place. */
  letGo(goes: boolean, speed: number, then: () => void): void;
};
/** The one in front, to be taken off what is under it, by a finger or by itself. Until it is, everything is as it was. */
export function carry(front: Screen, below: HTMLElement | Copy): Carried | null {
  const face = faceOf(front);
  if (!face) return null;
  if (calm()) return { to: () => {}, letGo: (_, __, then) => then() };
  const width = window.innerWidth;
  const now = lay(face, below);
  let far = 0;
  now.put(0);
  return {
    to: (x) => now.put((far = Math.min(width, Math.max(0, x))) / width),
    letGo(out, speed, then) {
      now.go(out ? 1 : 0, paceOf(out ? width - far : far, out ? speed : -speed, width), () => {
        if (!out) now.clear();
        then();
      });
    },
  };
}

/** From the edge, some phones move the screens by themselves, after the finger: one that does not say so is known by where the finger went down. */
const BY_EDGE = 32;
const SWIPE_MS = 3000;
let edgeAt = -Infinity;
export function watchEdges() {
  const down = ({ touches }: TouchEvent) => {
    const { clientX } = touches[0]!;
    edgeAt = clientX < BY_EDGE || clientX > window.innerWidth - BY_EDGE ? performance.now() : -Infinity;
  };
  window.addEventListener("touchstart", down, { capture: true, passive: true });
}
export const bySwipe = (event: PopStateEvent) => event.hasUAVisualTransition || performance.now() - edgeAt < SWIPE_MS;
