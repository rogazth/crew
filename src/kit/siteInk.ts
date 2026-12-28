import { useSyncExternalStore, type CSSProperties } from "react";
import { onSiteIcons, siteInk, type SiteInk } from "../lib/siteIcons";
import "./siteInk.css";

/** The icon of a link's site, once it is known. */
export const useSiteInk = (url: string): SiteInk | null => useSyncExternalStore(onSiteIcons, () => siteInk(url));

/** What `[data-site]` draws. */
export const inkStyle = ({ light, dark }: SiteInk) => ({ "--site": `url("${light}")`, "--site-dark": `url("${dark}")` }) as CSSProperties;

/** Where each stretch of the letters of a block is, and how long it is. */
function linesOf(block: Element): number[][] {
  const lines: number[][] = [];
  const letters = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const stretch = document.createRange();
  while (letters.nextNode()) {
    stretch.selectNodeContents(letters.currentNode);
    for (const { top, width } of stretch.getClientRects()) lines.push([top, width]);
  }
  return lines;
}

/** Draws an icon that came late, and says whether each word is still on its line. */
export function staysOnItsLines(block: Element, draw: () => void): boolean {
  const before = linesOf(block);
  draw();
  const after = linesOf(block);
  return before.length === after.length && before.every((line, at) => line.every((value, side) => Math.abs(value - after[at]![side]!) < 1));
}
