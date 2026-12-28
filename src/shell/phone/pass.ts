import { FAR, MOVE } from "../../kit/slides";
import { moves } from "../../lib/windowMoves";
import type { Screen } from "./stack";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Those of the sidebar, which goes over the window from its own side (phone.css). */
const isList = (screen: Screen) => screen.on === "list" || (screen.on === "settings" && screen.section === null);

let passing: Animation[] = [];

/**
 * One screen gives its place to another: what comes, comes from the side the person is going to. Nothing is laid out for it, for only where it is
 * drawn changes and how much of it is seen, which the screen does by itself at its own pace. Under the list that goes, or comes, it moves with it.
 */
export function pass(from: Screen, to: Screen, way: "on" | "back") {
  const [left, came] = [isList(from), isList(to)];
  if (calm() || (left && came)) return;
  // By then it is drawn, and not yet seen.
  requestAnimationFrame(() => {
    const sheet = document.querySelector(".win-settings") ?? document.querySelector(".win-main");
    for (const one of passing) one.cancel();
    const aside = `translateX(${way === "on" ? FAR : -FAR}px)`;
    const move = came ? { transform: ["none", `translateX(${FAR}px)`] } : { transform: [aside, "none"], ...(!left && { opacity: [0, 1] }) };
    moves(MOVE.duration);
    // Not the sheet itself: what is behind it would be seen.
    passing = [...(sheet?.children ?? [])].map((part) => part.animate(move, MOVE));
  });
}

/** From the edge, the phone moves the screens itself, after the finger: one that does not say so is known by where the finger went down. */
const EDGE = 32;
const SWIPE_MS = 3000;
let edgeAt = -Infinity;
export function watchEdges() {
  const down = ({ touches }: TouchEvent) => {
    const { clientX } = touches[0]!;
    edgeAt = clientX < EDGE || clientX > window.innerWidth - EDGE ? performance.now() : -Infinity;
  };
  window.addEventListener("touchstart", down, { capture: true, passive: true });
}
export const bySwipe = (event: PopStateEvent) => event.hasUAVisualTransition || performance.now() - edgeAt < SWIPE_MS;

/** What changes until it is drawn is there at once. */
export function atOnce() {
  const page = document.documentElement;
  page.toggleAttribute("data-at-once", true);
  requestAnimationFrame(() => requestAnimationFrame(() => page.toggleAttribute("data-at-once", false)));
}
