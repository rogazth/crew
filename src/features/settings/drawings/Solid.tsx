import { useId, type ReactNode } from "react";
import { LIES, type Shape } from "./isometry";

type SolidProps = Shape & { /** How much light there is on its edge. */ bright?: number; /** What is on its face. */ children?: ReactNode };

/** A block, drawn: its walls, its face, the light on the face's upper edges, and what is on it, drawn flat. */
export function Solid({ of: { side, at, around, walls }, tones, wide, high, round, bright = 0.5, children }: SolidProps) {
  const id = useId();
  const r = round - 0.6;
  return (
    <>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={walls.from[0]} y1={walls.from[1]} x2={walls.to[0]} y2={walls.to[1]}>
        {walls.stops.map(({ at: offset, color }, stop) => (
          <stop key={stop} offset={offset} stopColor={color} />
        ))}
      </linearGradient>
      <path d={around} fill={`url(#${id})`} />
      <g transform={LIES[side](at)}>
        <rect width={wide} height={high} rx={round} fill={tones[side]} />
        <path d={side === "up" ? `M.6 ${high - round}V${round}a${r} ${r} 0 0 1 ${r}-${r}H${wide - round}` : `M.6 ${round}a${r} ${r} 0 0 1 ${r}-${r}H${wide - round}a${r} ${r} 0 0 1 ${r} ${r}`} fill="none" stroke="#fff" strokeOpacity={bright} strokeWidth=".9" />
        {children}
      </g>
    </>
  );
}
