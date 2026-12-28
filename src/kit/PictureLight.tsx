import type { ReactNode } from "react";
import { Signal } from "./Signal";

/** A picture that may have a light on its lower right corner: with it or without, it takes the same room. What parts them is cut out of the
 *  picture, so it is always as what is behind, also under the pointer. */
export function PictureLight({ light, children }: { light: "stopped" | null; children: ReactNode }) {
  return (
    <span className="relative block flex-none">
      <span className={`block ${light ? "[mask:radial-gradient(circle_at_calc(100%-1.5px)_calc(100%-1.5px),transparent_5.25px,#000_5.75px)]" : ""}`}>{children}</span>
      {light && (
        <span className="absolute -right-[5px] -bottom-[5px]">
          <Signal light={light} />
        </span>
      )}
    </span>
  );
}
