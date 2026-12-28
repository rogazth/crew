import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { drag, isNo, knowOwn } from "../kit/drop";
import { pull, type Held } from "../kit/pull";
import type { Carried } from "../lib/carry";
import { getReady, handOver, isBack, letGoOutside, pickUp, putDown, settleAway, thingsOf, useCarry } from "../state/carry";
import { rightDoor } from "./door";
import { FileHeld } from "./FileHeld";
import { glide } from "./glide";

const LAND_MS = 180;
/** Where the pointer is on what it carries: over its corner, so what is under the pointer is seen. */
const BESIDE = { x: 10, y: 12 };
/** Rested on for this long, one that is small is made ready: pulled, it can go out at once. */
const REST_MS = 150;
const SMALL = 2 * 1024 * 1024;

type Point = { x: number; y: number };

/** Out of the window, or over a page of its browser: what is let go there is not the window's to take. */
const isOut = ({ x, y }: Point) => x <= 0 || y <= 0 || x >= innerWidth - 1 || y >= innerHeight - 1 || Boolean(document.elementFromPoint(x, y)?.closest("[data-page]"));

/**
 * The way out for what the pointer carries. The system has it as soon as it is out and its files are on this computer: `handed` is called
 * then. It also goes when they arrive late, with the pointer still. ⌘Tab with the button down is out too.
 */
export function wayOut(from: Point, handed: () => void) {
  let at = from;
  let behind = false;
  const out = () => behind || isOut(at);
  const go = () => {
    if (useCarry.getState().standing !== "ready" || useCarry.getState().away || !out()) return;
    stop();
    handed();
    void handOver();
  };
  const blur = (event: Event) => {
    if (event.target !== window) return;
    behind = event.type === "blur";
    go();
  };
  const unhear = useCarry.subscribe(go);
  window.addEventListener("blur", blur);
  window.addEventListener("focus", blur);
  const stop = () => {
    unhear();
    window.removeEventListener("blur", blur);
    window.removeEventListener("focus", blur);
  };
  return {
    to: (point: Point) => {
      at = point;
      go();
    },
    out,
    stop,
  };
}

/** What is said of it while it is carried: that it is still coming, before it gets to the edge, or why it can't go past it. */
export function saidOf(isOutside: boolean): string | null {
  const { late, from, why, standing } = useCarry.getState();
  if (late && from) return `Getting it from ${from}…`;
  return isOutside && standing === "cant" ? why : null;
}

/** Those that go together: the one that was pulled, and all that are chosen with it. */
function sourcesOf(element: HTMLElement, things: readonly Carried[]): HTMLElement[] {
  if (things.length < 2) return [element];
  return [...document.querySelectorAll<HTMLElement>(`[data-carry="${CSS.escape(element.dataset.carry!)}"][data-picked]`)];
}

/** Ends the landing that is under way. */
let settle: (() => void) | undefined;

function lift(element: HTMLElement, things: readonly Carried[], from: Point, handed: () => void): Held {
  settle?.();
  pickUp(things, element.closest(".win-main") ? "middle" : element.closest(".win-panel") ? "right" : null);
  const win = document.querySelector<HTMLElement>(".win")!;
  const door = rightDoor(win);
  const home = element.getBoundingClientRect();
  const sources = sourcesOf(element, things);
  for (const source of sources) source.dataset.liftedFile = "";
  const pointer = { ...from };

  const box = document.createElement("div");
  box.className = "held-box";
  const root = createRoot(box);
  let drawn = "";
  const draw = (says: string | null, no: boolean, bare: boolean) => {
    const now = JSON.stringify([says, no, bare]);
    if (drawn === now) return;
    drawn = now;
    root.render(createElement(FileHeld, { things, says, no, bare }));
  };
  const put = ({ x, y }: Point) => {
    box.style.transform = `translate(${x}px, ${y}px)`;
  };
  /** By the pointer, and whole within the window: past its edge nothing can be drawn. */
  const corner = (): Point => {
    const held = box.firstElementChild as HTMLElement | null;
    return { x: Math.max(8, Math.min(pointer.x + BESIDE.x, innerWidth - (held?.offsetWidth ?? 0) - 8)), y: Math.max(8, Math.min(pointer.y + BESIDE.y, innerHeight - (held?.offsetHeight ?? 0) - 8)) };
  };
  flushSync(() => draw(null, false, false));
  win.append(box);
  put(corner());

  const away = () => {
    for (const source of sources) delete source.dataset.liftedFile;
    box.remove();
    // Not while React is drawing.
    setTimeout(() => root.unmount());
  };
  const way = wayOut(from, () => {
    isGone = true;
    handed();
  });
  let isGone = false;

  // On each frame, not on each move: what is under a pointer that is still may scroll, or open.
  let next = 0;
  const step = () => {
    next = requestAnimationFrame(step);
    const out = way.out();
    door.at(out ? null : pointer.x);
    const take = out ? (drag.leave(), null) : drag.over(pointer.x, pointer.y);
    const no = isNo(take);
    const waits = saidOf(out);
    // Over a whole place it is said in the middle of it.
    const words = !take || take.as === "all" ? null : no ? take.refuses : (take.says ?? null);
    const says = no ? words : (waits ?? words);
    draw(says, no || (out && useCarry.getState().standing === "cant"), take?.as === "all" && !says);
    put(corner());
  };
  next = requestAnimationFrame(step);

  /** It goes into what took it, or back to where it was, and is no more. */
  const land = (to: () => Element | null, shrinks: boolean) => {
    const start = corner();
    const held = box.firstElementChild as HTMLElement | null;
    const size = { width: held?.offsetWidth ?? 0, height: held?.offsetHeight ?? 0 };
    const finish = () => {
      settle = undefined;
      stop();
      away();
    };
    const stop = glide(
      LAND_MS,
      (at) => {
        const element = to();
        const goal = element?.isConnected ? element.getBoundingClientRect() : null;
        if (goal) {
          const scale = shrinks ? 0.4 : 0.8;
          put({ x: start.x + (goal.left + goal.width / 2 - (size.width * scale) / 2 - start.x) * at, y: start.y + (goal.top + goal.height / 2 - (size.height * scale) / 2 - start.y) * at });
          if (held) held.style.scale = String(1 - (1 - scale) * at);
        }
        box.style.opacity = String(1 - at ** 3);
      },
      finish,
    );
    settle = finish;
  };

  return {
    to: (x, y) => {
      pointer.x = x;
      pointer.y = y;
      way.to(pointer);
    },
    land: (drop) => {
      cancelAnimationFrame(next);
      way.stop();
      if (isGone) {
        door.shut(false);
        drag.leave();
        return away();
      }
      if (drop && way.out()) {
        door.shut(false);
        drag.leave();
        letGoOutside();
        return land(() => null, false);
      }
      if (drop) drag.over(pointer.x, pointer.y);
      const onto = drop ? drag.drop() : null;
      door.shut(onto !== null && document.elementFromPoint(pointer.x, pointer.y)?.closest(".win-panel") != null);
      if (!onto) drag.leave();
      putDown();
      if (onto) land(onto, true);
      else land(() => (home.width > 0 ? element : null), false);
    },
  };
}

const carriedAt = (at: EventTarget | null) => (at instanceof Element ? at.closest<HTMLElement>("[data-carry]") : null);

/** Hears, once for the window, the presses on what wears `data-carry`: pulled, it goes with the pointer, inside the window or out of it. */
export function startFileDrag() {
  knowOwn(isBack);
  let rests: ReturnType<typeof setTimeout> | undefined;
  let on: HTMLElement | null = null;
  window.addEventListener("pointerover", ({ target, buttons }) => {
    const element = carriedAt(target);
    if (element === on) return;
    on = element;
    clearTimeout(rests);
    if (!element || buttons !== 0) return;
    rests = setTimeout(() => {
      const things = thingsOf(element);
      if (things.length > 0 && things.every(({ size, folder }) => !folder && size !== null) && things.reduce((all, { size }) => all + size!, 0) <= SMALL) getReady(things);
    }, REST_MS);
  });
  window.addEventListener("pointerdown", (press) => {
    const element = carriedAt(press.target);
    if (!element || press.button !== 0 || press.ctrlKey) return;
    clearTimeout(rests);
    // With one of these it is chosen, not opened: there is no hurry.
    if (!press.metaKey && !press.shiftKey) getReady(thingsOf(element));
    const things = () => thingsOf(element);
    const from = { x: press.clientX, y: press.clientY };
    // What was pressed may go from the page while it is carried, as when another tab opens under it: the window holds the pointer.
    const win = document.querySelector<HTMLElement>(".win")!;
    if (things().length > 0) pull(press, win, (_, handed) => lift(element, things(), from, handed));
  });
  // The system says nothing when it ends: it is over once it is let go here, or the pointer is seen with no button down.
  window.addEventListener("drop", () => setTimeout(settleAway), true);
  window.addEventListener("pointermove", ({ buttons }) => buttons === 0 && settleAway(), true);
}
