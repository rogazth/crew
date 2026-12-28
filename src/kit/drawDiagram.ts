import { detectType, load, registered, render } from "pele/lazy";
import { cleanSvg } from "../lib/cleanSvg";

/** A diagram as an element to clone, and its size. */
export type Drawing = { svg: SVGSVGElement; width: number; height: number };

/** Longer than this, or with more lines between things, laying it out would hold the window. */
const MOST = { limit: 20_000, outputLimit: 1_000_000, maxEdges: 500 };
/** On each side of it, in its box (markdown.css). */
const ROOM = 14;

/** Brings what draws that kind of diagram, if it is not here. */
export async function kindOf(text: string): Promise<void> {
  await load(detectType(text));
}

/** Whether what draws it is here, and it can be drawn at once. */
export function isKindHere(text: string): boolean {
  const kind = detectType(text);
  return kind !== null && registered(kind);
}

/** Draws it to fit in a box. It throws for what is no diagram. Its colours are the page's (markdown.css), so they follow it. */
export function drawDiagram(text: string, box: HTMLElement): Drawing {
  const { svg, width, height } = render(text, {
    ...MOST,
    fontFamily: getComputedStyle(box).fontFamily,
    fontSize: 13.5,
    maxWidth: box.clientWidth - 2 * ROOM,
    linkSchemes: ["http", "https", "mailto"],
    images: false,
    idPrefix: `diagram-${(last += 1)}-`,
  });
  return { svg: cleanSvg(svg), width, height };
}
let last = 0;

/** The window's font as a data address. The packaged window is files, which a page can't fetch. */
const fontHere = () => import("@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2?inline").then((module) => module.default);

function make(name: string, all: Record<string, string>) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(all)) element.setAttribute(key, value);
  return element;
}

/** So many times its size on the page: it is asked for to see it better. */
const LARGE = 2;

/** The diagram on the page as a file that stands by itself: in the colours it has now, on its ground, and with its font, which an image can't take from the page. */
export async function diagramFile({ width, height }: Drawing, place: HTMLElement): Promise<Blob> {
  const alone = place.querySelector("svg")!.cloneNode(true) as SVGSVGElement;
  const style = getComputedStyle(place);
  for (const name of style) if (name.startsWith("--pele-")) alone.style.setProperty(name, style.getPropertyValue(name));
  const font = await fontHere();
  const { x, y } = alone.viewBox.baseVal;
  const [across, down] = [width + 4 * ROOM, height + 4 * ROOM];
  const whole = { x: String(x - 2 * ROOM), y: String(y - 2 * ROOM), width: String(across), height: String(down) };
  for (const [key, value] of Object.entries({ viewBox: `${whole.x} ${whole.y} ${across} ${down}`, width: String(LARGE * across), height: String(LARGE * down) })) alone.setAttribute(key, value);
  const face = make("style", {});
  face.textContent = `@font-face{font-family:"Hanken Grotesk Variable";font-weight:100 900;src:url(${font})}`;
  const ground = make("rect", whole);
  ground.style.fill = "var(--pele-bg)";
  alone.prepend(face, ground);
  return new Blob([new XMLSerializer().serializeToString(alone)], { type: "image/svg+xml" });
}
