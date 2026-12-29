import { inkOf, type Glance } from "../../lib/plans";

/** Of 32 across: how thick each ring is and what is between two, for one, two and three of them. More would be too thin to read. */
const RINGS = [
  { thick: 5, apart: 0 },
  { thick: 4.75, apart: 1.5 },
  { thick: 3.75, apart: 1.25 },
];
/** What is seen of the track between the two ends of a ring that is nearly whole. With all of it free the ends meet. */
const GAP = 1.5;

/** One ring in another for each provider, in its colour, the first outside: it fills with what is left, and is whole when all of it is free. */
export function UsageRings({ shown, size }: { shown: readonly Glance[]; size: number }) {
  const { thick, apart } = RINGS[shown.length - 1]!;
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 32 32" fill="none" strokeWidth={thick} strokeLinecap="round" className="block flex-none -rotate-90">
      {shown.map(({ provider, limit: { left } }, at) => {
        const radius = 16 - thick / 2 - at * (thick + apart);
        const around = 2 * Math.PI * radius;
        const long = left >= 1 ? around : Math.min(left * around, around - thick - GAP);
        return (
          <g key={provider} stroke={inkOf(provider)}>
            <circle cx="16" cy="16" r={radius} strokeOpacity="0.22" />
            {left > 0 && <circle cx="16" cy="16" r={radius} strokeDasharray={`${long} ${around}`} className="transition-[stroke-dasharray] duration-200 ease-out" />}
          </g>
        );
      })}
    </svg>
  );
}
