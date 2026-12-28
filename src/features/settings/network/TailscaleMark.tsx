/** Which of its nine dots are the full ones. */
const FULL = [3, 4, 5, 7];

/** Tailscale's mark, as they draw it, in the ink of what it is on. */
export const TailscaleMark = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 23 23" fill="currentColor" aria-hidden className="block">
    {Array.from({ length: 9 }, (_, at) => (
      <circle key={at} cx={3.4 + (at % 3) * 8.05} cy={3.4 + Math.floor(at / 3) * 8.05} r={2.7} opacity={FULL.includes(at) ? 1 : 0.2} />
    ))}
  </svg>
);
