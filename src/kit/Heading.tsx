import type { ReactNode } from "react";

/** The label over a list. It starts where what is in the rows does. A part of a page has a PagePart (Page.tsx). */
export function Heading({ children }: { children: ReactNode }) {
  return <h2 className="px-1.5 pt-4 pb-1 text-small font-medium text-quiet">{children}</h2>;
}
