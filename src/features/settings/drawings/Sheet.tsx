import type { CSSProperties, ReactNode } from "react";

export type Place = readonly [number, number];
type SheetProps = {
  /** Where the corner that all on it is measured from is seen. */
  from: Place;
  /** How far it goes, now and then, and comes back. */
  by?: Place;
  children: ReactNode;
};

/** A sheet of a drawing, over the one before. What moves has one of its own, so that nothing is drawn again meanwhile. */
export const Sheet = ({ from: [x, y], by, children }: SheetProps) => (
  <svg viewBox="0 0 236 160" {...(by && { "data-goes": "", style: { "--by": `${by[0]}px ${by[1]}px` } as CSSProperties })}>
    <g transform={`translate(${x} ${y})`}>{children}</g>
  </svg>
);
