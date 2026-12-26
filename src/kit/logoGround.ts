import { useSyncExternalStore } from "react";
import { groundOfLogo, type Ground } from "../lib/ground";

const SIDE = 24;
/** By its address, once it was looked at. */
const known = new Map<string, Ground>();
const looking = new Set<string>();
const hearing = new Set<() => void>();

async function look(src: string): Promise<Ground> {
  // Asked for so its points can be read. The one on screen is another, which shows whatever comes of this.
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  try {
    await image.decode();
    const canvas = new OffscreenCanvas(SIDE, SIDE);
    const paper = canvas.getContext("2d")!;
    paper.drawImage(image, 0, 0, SIDE, SIDE);
    return groundOfLogo(paper.getImageData(0, 0, SIDE, SIDE).data);
  } catch {
    // It can't be told: on paper every logo reads.
    return "light";
  }
}

function tell(src: string) {
  if (known.has(src) || looking.has(src)) return;
  looking.add(src);
  void look(src).then((ground) => {
    known.set(src, ground);
    looking.delete(src);
    for (const hear of hearing) hear();
  });
}

/** What a logo needs under it to be seen, once that is known. */
export const useLogoGround = (src: string | null): Ground =>
  useSyncExternalStore(
    (hear) => {
      hearing.add(hear);
      if (src) tell(src);
      return () => hearing.delete(hear);
    },
    () => (src && known.get(src)) || null,
  );
