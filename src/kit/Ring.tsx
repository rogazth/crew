import type { ReactNode } from "react";
import { lowInk } from "./low";

type RingProps = {
  /** How much of it is drawn, and how much is left, which gives the colour. Both from 0 to 1. */
  filled: number;
  left: number;
  size?: number;
  className?: string;
  /** What is in its middle. */
  children?: ReactNode;
};

const R = 12.2;
const ROUND = 2 * Math.PI * R;

/** An amount as a ring, in the ink of where it is. It only draws: whoever has it says the amount in words. */
export function Ring({ filled, left, size = 28, className, children }: RingProps) {
  return (
    <span aria-hidden className={`grid flex-none place-items-center *:col-start-1 *:row-start-1 ${className ?? ""}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 28 28" fill="none" strokeWidth="3.5" className="-rotate-90">
        <circle cx="14" cy="14" r={R} stroke="currentColor" opacity=".4" />
        <circle
          cx="14"
          cy="14"
          r={R}
          stroke={lowInk(left)}
          strokeLinecap={filled > 0 ? "round" : "butt"}
          strokeDasharray={ROUND}
          strokeDashoffset={ROUND * (1 - filled)}
          className="transition-[stroke-dashoffset,stroke] duration-200 ease-out"
        />
      </svg>
      {children}
    </span>
  );
}
