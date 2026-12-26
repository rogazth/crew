import type { ReactNode } from "react";

/** The label over a group of rows. */
export function Heading({ children }: { children: ReactNode }) {
  return <h2 className="px-1.5 pt-4 pb-1 text-label text-quiet">{children}</h2>;
}
