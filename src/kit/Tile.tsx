import type { ReactNode } from "react";

/** A workspace's picture: its image, or `children` (an icon, its initials) on a soft square. `fill`: a photo, not a logo to show whole.
 *  `raised`: a large one, off the tone it stands on. */
export function Tile({ size, image, fill = false, raised = false, children }: { size: number; image?: string | null | undefined; fill?: boolean; raised?: boolean; children?: ReactNode }) {
  const empty = raised ? "bg-card font-strong shadow-lift" : "bg-box font-medium";
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.42 }}
      className={`grid flex-none place-items-center overflow-hidden leading-none text-t1 ${size < 28 ? "rounded-r1" : "rounded-[28%]"} ${image ? "outline-1 -outline-offset-1 outline-[var(--imgline)]" : empty}`}
    >
      {image ? <img src={image} alt="" draggable={false} className={`size-full ${fill ? "object-cover" : "object-contain"}`} /> : children}
    </span>
  );
}
