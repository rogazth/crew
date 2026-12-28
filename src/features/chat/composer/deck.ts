const MOVE = { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** It is somewhere else now, and goes there from where it was. One already on its way goes on from where it is: the moves add up. */
function comeFrom(part: Element, x: number) {
  if (Math.abs(x) < 0.5 || isStill()) return;
  part.animate({ transform: [`translateX(${x}px)`, "none"] }, { ...MOVE, composite: "add" });
}

export type Places = Map<Element, number>;

/** Takes each part from the place it had in its line to the one it has, and keeps that one. What was not there shows in its place. */
export function follow(parts: Iterable<HTMLElement>, placeOf: (part: HTMLElement) => number, held: Places) {
  const first = held.size === 0;
  const now: [Element, number][] = [];
  for (const part of parts) {
    const [place, was] = [placeOf(part), held.get(part)];
    now.push([part, place]);
    if (was !== undefined) comeFrom(part, was - place);
    else if (!first && !isStill()) part.animate({ opacity: [0, 1] }, { duration: 200, easing: "ease-out" });
  }
  held.clear();
  for (const [part, place] of now) held.set(part, place);
}

/** What comes after the chip in the tray, up to the room that is left: it goes along when the chip is `by` narrower. */
export function pushRest(chip: Element, by: number) {
  for (let part = chip.nextElementSibling; part && !part.matches(".flex-1"); part = part.nextElementSibling) comeFrom(part, by);
}
