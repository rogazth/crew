/** One inside the other, the first outside. Each is an amount from 0 to 1 in its own ink. */
type RingsProps = { rings: readonly { key: string; filled: number; ink: string }[]; size?: number };

const WIDTH = 3;
const GAP = 1;

/** Up to three amounts as rings that share a centre. Like Ring.tsx it only draws: whoever has it says them in words. */
export function Rings({ rings, size = 28 }: RingsProps) {
  const middle = size / 2;
  return (
    <svg aria-hidden width={size} height={size} fill="none" strokeWidth={WIDTH} className="block flex-none -rotate-90">
      {rings.map(({ key, filled, ink }, at) => {
        const r = middle - WIDTH / 2 - at * (WIDTH + GAP);
        const round = 2 * Math.PI * r;
        return (
          <g key={key} stroke={ink}>
            <circle cx={middle} cy={middle} r={r} opacity=".28" />
            <circle
              cx={middle}
              cy={middle}
              r={r}
              strokeLinecap={filled > 0 ? "round" : "butt"}
              strokeDasharray={round}
              strokeDashoffset={round * (1 - filled)}
              className="transition-[stroke-dashoffset] duration-200 ease-out"
            />
          </g>
        );
      })}
    </svg>
  );
}
