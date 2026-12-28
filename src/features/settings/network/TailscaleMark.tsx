/** The three rows of its logo: the T is in full ink, and the rest of it faint. */
const DOTS = [3, 12, 21].flatMap((y) => [3, 12, 21].map((x) => ({ x, y, full: y === 12 || (y === 21 && x === 12) })));

/** Tailscale's own mark, in the ink of what it is on. */
export const TailscaleMark = ({ size = 14 }: { size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className="block flex-none">
    {DOTS.map(({ x, y, full }) => (
      <circle key={`${x} ${y}`} cx={x} cy={y} r="3" opacity={full ? 1 : 0.3} />
    ))}
  </svg>
);
