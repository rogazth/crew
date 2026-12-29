import { deedWords, type Deed } from "../lib/browser/deeds";
import { liveOf, useLive } from "./browserPages";

/** Where an agent acts in a page, in the page's own pixels. */
type Point = { x: number; y: number };
/** What draws it hears of where it goes, and of what it does there: null once it is done. */
type Hand = { go(at: Point, press: boolean): void; tell(deed: Deed | null): void };

/** The last place in each page and what is done there, and who draws it now. They change many times a second at times, so they are no state: nothing is drawn again for them. */
const points = new Map<string, Point>();
/** `over`: when it was done. It is kept, as it may be before what draws it is there. */
const deeds = new Map<string, { deed: Deed; over?: number }>();
const hands = new Map<string, Hand>();

/** It only looks at the page. An agent does so right after all it does, and that would leave no time to read what it did. */
const onlyLooks = ({ does }: Deed) => does === "read" || does === "look" || does === "wait";

export function moveHand(id: string, at: Point, press: boolean) {
  points.set(id, at);
  hands.get(id)?.go(at, press);
}

export function tellHand(id: string, deed: Deed | null) {
  const last = deeds.get(id);
  // Before there is what draws them, the last thing it did is what is shown first.
  if (deed && last && !hands.has(id) && onlyLooks(deed) && !onlyLooks(last.deed) && performance.now() - (last.over ?? 0) < READ_MS) return;
  if (deed) deeds.set(id, { deed });
  else if (last) last.over ??= performance.now();
  hands.get(id)?.tell(deed);
}

/** The agent let go of the page: the next one comes in anew. */
export function dropHand(id: string) {
  points.delete(id);
  deeds.delete(id);
}

const PRESS: KeyframeAnimationOptions = { duration: 220, delay: 140, easing: "ease-out" };
/** What is done in no time is still read: the words stay this long before others take their place, and this long once it is over. */
const READ_MS = 450;
const OVER_MS = 1400;
/** From the pointer's tip to its words, and from them to the page's edge. */
const BESIDE = { x: 14, y: 18 };
const EDGE = 6;
/** What the bar at the page's foot takes, which they are never over. */
const BAR = 58;

/** Moves `node` to where the agent acts, by its transform alone, with `words` beside it. Until it has been anywhere, the words are by themselves. */
export function followHand(id: string, node: HTMLElement, words: HTMLElement): () => void {
  let at: Point | null = null;
  let since = -Infinity;
  /** What waits for the words before it to be read. */
  let next: Deed | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number, run: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };

  /** On the side of the pointer that has room for them. */
  const place = () => {
    const box = node.offsetParent;
    if (!box) return;
    const { offsetWidth: wide, offsetHeight: tall } = words;
    let x = (box.clientWidth - wide) / 2;
    const lowest = box.clientHeight - BAR - tall;
    let y = lowest;
    if (at) {
      x = at.x + BESIDE.x + wide + EDGE > box.clientWidth ? Math.max(EDGE - at.x, -wide - EDGE) : BESIDE.x;
      // What it acts on may be under the bar itself.
      y = at.y + BESIDE.y > lowest ? Math.min(-tall - EDGE, lowest - at.y) : BESIDE.y;
    }
    words.style.transform = `translate(${x}px, ${y}px)`;
  };
  const write = (deed: Deed) => {
    next = null;
    since = performance.now();
    words.textContent = deedWords(deed);
    node.dataset.does = deed.does;
    place();
    const now = deeds.get(id);
    if (now?.over !== undefined) fade();
    else if (now && now.deed !== deed) later(READ_MS, () => write(now.deed));
  };
  const fade = () => later(OVER_MS, () => delete node.dataset.does);

  const hand: Hand = {
    go({ x, y }, press) {
      const { zoom } = liveOf(useLive.getState(), id);
      at = { x: x * zoom, y: y * zoom };
      node.style.transform = `translate(${at.x}px, ${at.y}px)`;
      place();
      // The first time it comes up in its place: there is nowhere to come from.
      if (node.dataset.on === undefined) {
        void node.offsetWidth;
        node.dataset.on = "";
      }
      if (press && !matchMedia("(prefers-reduced-motion: reduce)").matches) node.firstElementChild!.animate([{ scale: 1 }, { scale: 0.82 }, { scale: 1 }], PRESS);
    },
    tell(deed) {
      if (deed) {
        if (next && onlyLooks(deed) && !onlyLooks(next)) return;
        next = deed;
        // The same one, that now says what it is done to, has no words of another's to wait for.
        later(node.dataset.does === deed.does ? 0 : Math.max(0, since + READ_MS - performance.now()), () => write(deed));
      } else if (!next) fade();
    },
  };
  hands.set(id, hand);
  const last = points.get(id);
  if (last) hand.go(last, false);
  const now = deeds.get(id);
  if (now && performance.now() - (now.over ?? performance.now()) < OVER_MS) hand.tell(now.deed);
  return () => {
    clearTimeout(timer);
    if (hands.get(id) === hand) hands.delete(id);
  };
}
