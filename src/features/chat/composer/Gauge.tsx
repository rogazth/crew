import { lowInk } from "../../../kit/low";

const SIZE = 18;
const THICK = 3.5;
const R = (SIZE - THICK) / 2 - 0.5;
const ROUND = 2 * Math.PI * R;

/**
 * An amount as a ring that fills from the top. It stands beside others that turn (kit/Signal.tsx), so it is no thin line with a round end but a
 * thick band cut straight, a third larger, on a whole track.
 */
export function Gauge({ filled, className }: { filled: number; className?: string }) {
  const band = { cx: SIZE / 2, cy: SIZE / 2, r: R };
  return (
    <svg aria-hidden width={SIZE} height={SIZE} fill="none" strokeWidth={THICK} className={`-rotate-90 ${className ?? ""}`}>
      <circle {...band} stroke="currentColor" opacity=".24" />
      <circle {...band} stroke={lowInk(1 - filled)} strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - filled)} className="transition-[stroke-dashoffset,stroke] duration-200 ease-out" />
    </svg>
  );
}
