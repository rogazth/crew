import type { ReactNode } from "react";
import type { Paint } from "./shapes";

type SolidProps = { d: string; paint: Paint; /** How thick it is. */ deep?: number; tilt?: number; at?: readonly [number, number]; /** Makes it fatter, and its corners round. */ fat?: number; children?: ReactNode };

/** A thing: what it is cut like, the same again under it for its edge, and what is on its face. */
export function Solid({ d, paint: { face, edge }, deep = 4, tilt = 0, at: [x, y] = [0, 0], fat = 0, children }: SolidProps) {
  const cut = (color: string) => <path d={d} fill={color} {...(fat > 0 && { stroke: color, strokeWidth: fat, strokeLinejoin: "round", strokeLinecap: "round" })} />;
  return (
    <>
      <g transform={`translate(${x} ${y + deep}) rotate(${tilt})`}>{cut(edge)}</g>
      <g transform={`translate(${x} ${y}) rotate(${tilt})`}>
        {cut(face)}
        {children}
      </g>
    </>
  );
}

/** The light on it: a short line, up on the left. */
export const Shine = ({ d, paint, wide = 4 }: { d: string; paint: Paint; wide?: number }) => <path d={d} fill="none" stroke={paint.light} strokeWidth={wide} strokeLinecap="round" />;
