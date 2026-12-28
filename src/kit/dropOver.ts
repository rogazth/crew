import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DropHere, type DropArt } from "./DropHere";

const LEAVES_MS = 120;
/** How long why something was not taken stays, once it was let go of. */
const READ_MS = 2600;

type Said = { art: DropArt; says: string; no: boolean };
type Over = { place: HTMLElement; box: HTMLElement; root: Root; said: Said; was: string };
let over: Over | null = null;
let reading: ReturnType<typeof setTimeout> | undefined;

const draw = ({ root, said }: Over, leaves = false) => root.render(createElement(DropHere, { ...said, leaves }));

/** Draws over a place what letting go there does. The same place keeps its own, so nothing blinks; null takes it away. */
export function drawOver(place: HTMLElement | null, said: Said | null) {
  clearTimeout(reading);
  if (over && over.place !== place) leave();
  if (!place || !said) return;
  if (!over) {
    const box = document.createElement("div");
    box.className = "drop-over";
    // What is drawn within it is laid out by it.
    if (getComputedStyle(place).position === "static") place.style.position = "relative";
    place.append(box);
    over = { place, box, root: createRoot(box), said, was: "" };
  }
  const now = JSON.stringify(said);
  if (now === over.was) return;
  Object.assign(over, { said, was: now });
  draw(over);
}

/** It was let go there and could not be taken: why is read before it goes. */
export function sayThere(place: HTMLElement, said: Said) {
  drawOver(place, said);
  reading = setTimeout(leave, READ_MS);
}

function leave() {
  if (!over) return;
  const { box, root } = over;
  draw(over, true);
  over = null;
  setTimeout(() => {
    root.unmount();
    box.remove();
  }, LEAVES_MS);
}
