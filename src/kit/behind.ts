/**
 * The window behind a phone's drawers (drawers.ts): it goes back a little as the first of them comes up, and the ground shows around it. It is one
 * place for all of them, so what opens from a drawer leaves it as it is. Only its transform moves; its corners are round from the first frame.
 * It is all of the page's root and not `.win`, whose own style is of what is in it too: that would be styled again at each frame.
 */

/** As long as the spring of drawer.css takes. */
export const SPRING = 480;
/** What it leaves at each side, and over it. */
const SIDE = 13;
const OVER = 14;

/** What is behind, while anything of it is seen, and the ground it leaves. */
let win: HTMLElement | null = null;
let ground: HTMLElement | null = null;
/** How far back it goes by itself, from 0 to 1. Null: it goes with a finger. */
let to: 0 | 1 | null = 0;
let first = 0;
let rest: ReturnType<typeof setTimeout> | undefined;

/** How much smaller it is there. Not asked at each frame, as the width of the window has it all laid out first. */
let less = 0;
const put = (back: number) =>
  void (win!.style.transform = `scale(${(1 - less * back).toFixed(5)}) translate3d(0, calc((var(--safe-top) + ${OVER}px) * ${back.toFixed(4)}), 0)`);
const backNow = () => (1 - new DOMMatrix(getComputedStyle(win!).transform).a) / less;

function show(): boolean {
  if (win?.isConnected) return true;
  win = matchMedia("(prefers-reduced-motion: reduce)").matches ? null : document.getElementById("root");
  if (!win) return false;
  less = (2 * SIDE) / innerWidth;
  win.setAttribute("data-behind", "");
  ground ??= Object.assign(document.createElement("div"), { className: "drawer-ground" });
  document.body.prepend(ground);
  return true;
}

function clear() {
  // A busy page starts late, and is not there yet.
  if (win?.isConnected && backNow() > 0.001) return void (rest = setTimeout(clear, 60));
  win?.removeAttribute("data-behind");
  win?.style.removeProperty("transform");
  win?.style.removeProperty("transition");
  win = null;
  ground?.remove();
}

/** Goes back, or comes to its place, as its drawer comes or goes. From where it is, if it was still on its way. */
export function goBack(on: boolean, curve = "var(--spring)") {
  const next = on ? 1 : 0;
  if (next === to) return;
  const starts = win === null;
  if (starts && (!on || !show())) return void (to = 0);
  to = next;
  clearTimeout(rest);
  cancelAnimationFrame(first);
  const go = () => {
    win!.style.transition = `transform ${SPRING}ms ${curve}`;
    put(next);
    if (!on) rest = setTimeout(clear, SPRING + 40);
  };
  // With its drawer, which is drawn once at the foot of the window first.
  if (starts) first = requestAnimationFrame(() => (first = requestAnimationFrame(go)));
  else go();
}

/** How far back it is with its drawer `down` from its place: from where both were as the finger took them, in proportion to what is left of the way. */
export function backWith(down: number, height: number, from: { down: number; back: number }): number {
  const at = down > from.down ? (from.back * (height - down)) / Math.max(1, height - from.down) : from.down > 0 ? 1 - ((1 - from.back) * down) / from.down : from.back;
  return Math.min(1, Math.max(0, at));
}

/** Takes it from where it is, for it to go with a finger: the answer puts it where its drawer is. */
export function takeBack(down: number, height: number): (down: number) => void {
  if (!win) return () => {};
  cancelAnimationFrame(first);
  clearTimeout(rest);
  const from = { down, back: backNow() };
  to = null;
  win.style.transition = "none";
  put(from.back);
  return (down) => void (win && put(backWith(down, height, from)));
}
