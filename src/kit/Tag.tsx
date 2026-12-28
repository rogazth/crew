import type { ReactNode } from "react";

/** A short name set apart from the words beside it, inside a control. */
export const Tag = ({ children }: { children: ReactNode }) => (
  <span className="flex h-5 max-w-40 flex-none items-center rounded-r1 bg-on px-1.5 text-small font-medium text-t1">
    <span className="truncate">{children}</span>
  </span>
);
