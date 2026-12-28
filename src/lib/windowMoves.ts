/**
 * Whether the window is moving: someone scrolls it, or a drawer or a part of it goes from one place to another. What is drawn for its own sake
 * waits meanwhile: those frames are theirs.
 */
let until = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let moving = false;
const listeners = new Set<() => void>();

export const isMoving = () => moving;

export function onMoving(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function say(now: boolean) {
  if (moving === now) return;
  moving = now;
  for (const listener of listeners) listener();
}

function check() {
  const left = until - performance.now();
  timer = left > 0 ? setTimeout(check, left) : undefined;
  if (!timer) say(false);
}

/** It moves for this long from now. */
export function moves(ms: number) {
  until = Math.max(until, performance.now() + ms);
  timer ??= setTimeout(check, ms);
  say(true);
}

/** Resolves once it is still. */
export const still = () =>
  new Promise<void>((done) => {
    if (!moving) return done();
    const stop = onMoving(() => {
      if (moving) return;
      stop();
      done();
    });
  });

/** After the last of a scroll. */
const AFTER_SCROLL_MS = 140;
/** Of what a transition may take. Its end is not waited for: one that is taken from the page has none. */
const TRANSITION_MS = 500;
/** A button that gives under the finger is not the window. */
const PART = 200;

let scrolled = 0;
const byHand = () => {
  scrolled = performance.now();
  moves(AFTER_SCROLL_MS);
};

const passive = { capture: true, passive: true } as const;
addEventListener("wheel", byHand, passive);
addEventListener("touchmove", byHand, passive);
// It goes on after the finger left. A chat that follows what is written scrolls too, and is not the person.
addEventListener("scroll", () => performance.now() - scrolled < AFTER_SCROLL_MS && byHand(), passive);
document.addEventListener("transitionrun", ({ propertyName, target }) => {
  if (!/^(transform|translate|scale|height|width|left|right|top|bottom|grid-template-rows|grid-template-columns)$/.test(propertyName)) return;
  if (target instanceof HTMLElement && target.offsetWidth >= PART && target.offsetHeight >= PART) moves(TRANSITION_MS);
});
