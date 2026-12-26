import { create } from "zustand";
import type { Size } from "../lib/browser/size";
import { isDriven } from "./browserHolds";

/** The pages held to a size, by page, until they are let go or the window closes. While one is dragged it changes on each move: only who draws a number of it reads it. */
export const useSizes = create<Record<string, Size>>()(() => ({}));

export const sizeOf = (id: string): Size | undefined => useSizes.getState()[id];

/** Holds a page to a size, or, with null, lets it fill its tab. Not while an agent has it: what it aims at would move. */
export function setSize(id: string, size: Size | null) {
  if (isDriven(id)) return;
  useSizes.setState(({ [id]: _, ...rest }) => (size ? { ...rest, [id]: size } : rest), true);
}

/** Keeps a page's own element told of its size, which its CSS lays it out by (browser.css): React draws nothing for it. */
export function followSize(id: string, page: HTMLElement): () => void {
  const say = () => {
    const size = sizeOf(id);
    page.toggleAttribute("data-sized", size !== undefined);
    if (!size) return;
    page.style.setProperty("--w", `${size.width}`);
    page.style.setProperty("--h", `${size.height}`);
  };
  say();
  return useSizes.subscribe(say);
}
