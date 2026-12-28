import { render } from "katex";
import "katex/dist/katex.min.css";

/** Draws it there. False when it can't be read: then nothing is there. */
export function drawFormula(place: HTMLElement, text: string, block: boolean): boolean {
  try {
    // It is what an agent wrote: no command of it opens a link, brings an image or grows without end.
    render(text, place, { displayMode: block, output: "html", throwOnError: true, strict: "ignore", trust: false, maxSize: 20, maxExpand: 500 });
    return true;
  } catch {
    place.replaceChildren();
    return false;
  }
}
