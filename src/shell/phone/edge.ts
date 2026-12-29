import { claim, EDGE, goes, speedOf, traced, type Trace } from "./carry";
import { hurry, type Carried } from "./pass";

/** Safari moves its own pages from the edge, and no page can stop it: there the finger never gets here. As an app on the phone it is this alone (ways.ts). */
export const IN_SAFARI = (navigator as { standalone?: boolean }).standalone === false;

/** `carry`: takes the screen in front, if there is one to go back to. `asks`: there is something to ask before it is left, once it is in its place. */
type Way = { carry(): Carried | null; mayGo(): boolean; asks(): void; left(): void; stayed(): void };

/** A finger from the left edge takes the screen with it, and lets go of it here or there. */
export function edges(way: Way): (on: boolean) => void {
  let from: { x: number; y: number } | null = null;
  let held: Carried | null = null;
  let trail: Trace[] = [];
  const letGo = (out: boolean, speed: number) => {
    const may = out && way.mayGo();
    held!.letGo(may, may ? speed : Math.min(speed, 0), () => {
      if (may) return way.left();
      way.stayed();
      if (out) way.asks();
    });
    held = from = null;
  };
  const start = ({ touches, timeStamp }: TouchEvent) => {
    hurry();
    if (held) letGo(false, 0);
    const { clientX: x, clientY: y } = touches[0]!;
    from = touches.length === 1 && x <= EDGE ? { x, y } : null;
    trail = [{ at: timeStamp, x }];
  };
  const move = (event: TouchEvent) => {
    if (!from) return;
    const { clientX: x, clientY: y } = event.touches[0]!;
    if (!held) {
      const whose = claim(x - from.x, y - from.y);
      if (!whose) return;
      held = whose === "screen" && event.cancelable ? way.carry() : null;
      if (!held) return void (from = null);
    }
    event.preventDefault();
    trail = traced(trail, { at: event.timeStamp, x });
    held.to(x - from.x);
  };
  const end = ({ timeStamp }: TouchEvent) => {
    if (!held || !from) return void (from = null);
    const speed = speedOf(trail, timeStamp);
    letGo(goes(trail.at(-1)!.x - from.x, speed, window.innerWidth), speed);
  };
  window.addEventListener("touchstart", start, { capture: true, passive: true });
  window.addEventListener("touchend", end, { passive: true });
  window.addEventListener("touchcancel", () => (held ? letGo(false, 0) : (from = null)), { passive: true });
  // One that may take the move makes every scroll ask first: only while there is somewhere to go back to.
  let is = false;
  return (on) => {
    if (on === is || IN_SAFARI) return;
    is = on;
    if (on) window.addEventListener("touchmove", move, { passive: false });
    else window.removeEventListener("touchmove", move);
  };
}
