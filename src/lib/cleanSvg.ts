/**
 * What a drawing is made of. Anything else is left out: scripts, styles, which are the whole page's, images and what holds HTML. Who draws it says
 * it does as much; this holds whatever it lets by.
 */
const DRAWN = new Set(
  "svg a g path rect circle ellipse line polyline polygon text tspan textPath title desc defs marker linearGradient radialGradient stop clipPath mask pattern symbol use filter feDropShadow feGaussianBlur feOffset feMerge feMergeNode feFlood feComposite feBlend feColorMatrix".split(" "),
);
/** An address in a value, but for a place in the same drawing. */
const AWAY = /url\(\s*["']?(?!#)|image-set|@import|expression\s*\(|javascript:/i;

const keeps = ({ localName, value, ownerElement }: Attr) => {
  const name = localName.toLowerCase();
  if (name.startsWith("on") || name === "target") return false;
  // Where a link goes is for whoever hears it pressed (lib/links.ts).
  if (name === "href" && ownerElement!.localName === "a") return /^(?:https?|mailto):/i.test(value.trim());
  if (name === "href" || name === "src") return value.trim().startsWith("#");
  // Written with escapes, CSS reads an address where this sees none. No drawing needs one.
  return !value.includes("\\") && !AWAY.test(value);
};

/** The drawing in some SVG, with nothing that runs or asks for anything. */
export function cleanSvg(markup: string): SVGSVGElement {
  const root = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
  if (root.localName !== "svg" || root.querySelector("parsererror")) throw new Error("Not a drawing");
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (element.namespaceURI !== "http://www.w3.org/2000/svg" || !DRAWN.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) if (!keeps(attribute)) element.removeAttributeNode(attribute);
  }
  return document.importNode(root, true) as unknown as SVGSVGElement;
}
