/** What a finger does to the screen it carries, in numbers alone: pass.ts moves it, and edge.ts hears the finger. */

/** Where a finger was, and when. */
export type Trace = { at: number; x: number };

/** From here to the left edge a finger may take the whole screen. */
export const EDGE = 28;
/** A finger that has not moved for this long is still. */
const STILL = 80;
/** A screen let go goes on for this long at the speed it had. */
const GOES_ON = 250;
/** As far as it has to get by then, of the width there is. */
const FAR = 0.45;
/** This fast to the left, in px a ms, whoever carried it has changed their mind. */
const BACK = -0.15;

/** The screen under moves this much of what the one over it does, and is this dark while it is covered. */
const BEHIND = 0.3;

/** The first move says whose it is: across is the screen's, and any other is what is under the finger's. */
export function claim(dx: number, dy: number): "screen" | "page" | null {
  if (dx === 0 && dy === 0) return null;
  return dx > Math.abs(dy) ? "screen" : "page";
}

/** What of the way is of now, with where it is. */
export const traced = (way: readonly Trace[], now: Trace): Trace[] => [...way.filter(({ at }) => now.at - at <= STILL), now];

/** How fast it was let go, in px a ms: 0 if it had stopped first. */
export function speedOf(way: readonly Trace[], now: number): number {
  const [first, last] = [way[0], way.at(-1)];
  if (!first || !last || last.at <= first.at || now - last.at > STILL) return 0;
  return (last.x - first.x) / (last.at - first.at);
}

/** Whether it goes, once let go `far` from its place: by how far it is, or by how fast it was going. */
export const goes = (far: number, speed: number, width: number): boolean => far > 0 && speed > BACK && far + speed * GOES_ON > width * FAR;

export type Pace = { duration: number; easing: string };
/** By itself: fast at first, and it arrives slowly, as the phone's own. */
export const PACE: Pace = { duration: 420, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
/** How steep that one starts. */
const STEEP = 0.72 / 0.32;

/** What is `left` of the way, in px, is gone over from the speed the finger had towards there, so nobody sees where one ends and the other starts. */
export function paceOf(left: number, speed: number, width: number): Pace {
  const calm = 220 + (PACE.duration - 220) * Math.min(1, left / width);
  if (speed <= 0 || left <= 0) return { duration: Math.round(calm), easing: PACE.easing };
  // Five times as steep as a straight line is as much as the curve can start.
  const duration = Math.round(Math.max(140, Math.min(calm, (5 * left) / speed)));
  const slope = (speed * duration) / left;
  return { duration, easing: slope > STEEP ? `cubic-bezier(0.2, ${Math.min(1, 0.2 * slope).toFixed(3)}, 0.2, 1)` : PACE.easing };
}

/** Where each is, with the one over it `gone` out of the way: 0 covers the other whole, and at 1 it is out of the window. */
export const placed = (gone: number) => ({
  over: `translateX(${(gone * 100).toFixed(3)}%)`,
  under: `translateX(${((gone - 1) * BEHIND * 100).toFixed(3)}%)`,
  dim: (1 - gone).toFixed(4),
});
