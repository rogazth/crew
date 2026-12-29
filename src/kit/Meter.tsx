import { lowInk } from "./low";

type MeterProps = {
  label: string;
  /** As a ring's (Ring.tsx). */
  filled: number;
  left?: number;
  /** A point of it where something happens, from 0 to 1. */
  mark?: number | undefined;
  /** In pixels. */
  thick?: number;
  className?: string;
};

/** An amount as a thin bar, in the ink of where it is, or always in its own. */
export function Meter({ label, filled, left, mark, thick = 4, className }: MeterProps) {
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(filled * 100)} className={`relative block ${className ?? ""}`} style={{ height: thick }}>
      <span className="absolute inset-0 overflow-hidden rounded-full bg-on">
        <span className="block h-full rounded-full transition-[translate,background-color] duration-200 ease-out" style={{ background: left === undefined ? "currentColor" : lowInk(left), translate: `${(filled - 1) * 100}%` }} />
      </span>
      {mark !== undefined && <span className="absolute -top-[3px] h-2.5 w-0.5 -translate-x-1/2 rounded-full bg-t2 shadow-[0_0_0_1.5px_var(--pop)]" style={{ left: `${mark * 100}%` }} />}
    </span>
  );
}
