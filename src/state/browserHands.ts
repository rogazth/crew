import { liveOf, useLive } from "./browserPages";

/** Where an agent acts in a page, in the page's own pixels. */
type Point = { x: number; y: number };
type Hear = (at: Point, press: boolean) => void;

/** The last place in each page, and who draws it now. It moves many times a second at times, so it is no state: nothing is drawn again for it. */
const points = new Map<string, Point>();
const hands = new Map<string, Hear>();

export function moveHand(id: string, at: Point, press: boolean) {
  points.set(id, at);
  hands.get(id)?.(at, press);
}

/** The agent let go of the page: the next one comes in anew. */
export const dropHand = (id: string) => void points.delete(id);

const PRESS: KeyframeAnimationOptions = { duration: 220, delay: 140, easing: "ease-out" };

/** Moves `node` to where the agent acts, by its transform alone. */
export function followHand(id: string, node: HTMLElement): () => void {
  const go: Hear = ({ x, y }, press) => {
    const { zoom } = liveOf(useLive.getState(), id);
    node.style.transform = `translate(${x * zoom}px, ${y * zoom}px)`;
    // The first time it comes up in its place: there is nowhere to come from.
    if (node.dataset.on === undefined) {
      void node.offsetWidth;
      node.dataset.on = "";
    }
    if (press && !matchMedia("(prefers-reduced-motion: reduce)").matches) node.firstElementChild!.animate([{ scale: 1 }, { scale: 0.82 }, { scale: 1 }], PRESS);
  };
  hands.set(id, go);
  const last = points.get(id);
  if (last) go(last, false);
  return () => {
    if (hands.get(id) === go) hands.delete(id);
  };
}
