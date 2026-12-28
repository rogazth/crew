import type { ReactNode } from "react";
import { useFit } from "./logoGround";

/** A workspace's picture: its image, or `children` (an icon, its initials) on a soft square. One that is no square itself, as a round logo, stands on
 *  that same square, so all of them are of one shape. `fill`: a photo, not a logo to show whole. `raised`: a large one, off the tone it stands on. */
export function Tile({ size, image, fill = false, raised = false, children }: { size: number; image?: string | null | undefined; fill?: boolean; raised?: boolean; children?: ReactNode }) {
  const fit = useFit(image ?? null);
  const square = raised ? "bg-card font-strong shadow-lift" : "bg-box font-medium";
  // Nothing of it until it is known, a frame or two the first time: it would change size in sight.
  const shown = fit === "tight" ? "size-4/5 object-contain" : `size-full ${fill && fit === "whole" ? "object-cover" : "object-contain"} ${fit ? "" : "opacity-0"}`;
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.max(10, size * (size < 24 ? 0.6 : 0.42)) }}
      className={`grid flex-none place-items-center overflow-hidden leading-none text-t1 ${size < 28 ? "rounded-r1" : "rounded-[28%]"} ${image && fit === "whole" ? "outline-1 -outline-offset-1 outline-[var(--imgline)]" : square}`}
    >
      {image ? <img src={image} alt="" draggable={false} className={shown} /> : children}
    </span>
  );
}
