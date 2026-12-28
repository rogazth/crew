import { useSyncExternalStore } from "react";
import { fitOf, groundOfLogo, type Fit, type Ground } from "../lib/ground";

const SIDE = 24;
type Look = { ground: Ground; fit: Fit };
/** By its address, once it was looked at. */
const known = new Map<string, Look>();
const looking = new Set<string>();
const hearing = new Set<() => void>();

async function look(src: string): Promise<Look> {
  // Asked for so its points can be read. The one on screen is another, which shows whatever comes of this.
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  try {
    await image.decode();
    const canvas = new OffscreenCanvas(SIDE, SIDE);
    const paper = canvas.getContext("2d")!;
    paper.drawImage(image, 0, 0, SIDE, SIDE);
    const { data } = paper.getImageData(0, 0, SIDE, SIDE);
    return { ground: groundOfLogo(data), fit: fitOf(data, SIDE) };
  } catch {
    // It can't be told: on paper every logo reads.
    return { ground: "light", fit: "whole" };
  }
}

function tell(src: string) {
  if (known.has(src) || looking.has(src)) return;
  looking.add(src);
  void look(src).then((seen) => {
    known.set(src, seen);
    looking.delete(src);
    for (const hear of hearing) hear();
  });
}

const useLook = (src: string | null): Look | undefined =>
  useSyncExternalStore(
    (hear) => {
      hearing.add(hear);
      if (src) tell(src);
      return () => hearing.delete(hear);
    },
    () => (src ? known.get(src) : undefined),
  );

/** What a logo needs under it to be seen, once that is known. */
export const useLogoGround = (src: string | null): Ground => useLook(src)?.ground ?? null;

/** How a picture goes on a tile; undefined until it was looked at. */
export const useFit = (src: string | null): Fit | undefined => useLook(src)?.fit;
