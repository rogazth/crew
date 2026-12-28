import type { ComponentProps, ReactNode } from "react";
import { PRESS } from "./press";

/** A small control that says what it holds, on the surface it is on: a picture and a word. It takes a name as long as fits. */
export function Chip({ picture, className, children, ...rest }: { picture: ReactNode } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={`no-drag flex h-7 min-w-0 items-center gap-1.5 rounded-r2 px-2 whitespace-nowrap text-t2 ${PRESS} enabled:hover:bg-on enabled:hover:text-t1 disabled:opacity-45 aria-expanded:bg-on aria-expanded:text-t1 ${className ?? ""}`}
      {...rest}
    >
      {picture}
      {children}
    </button>
  );
}
