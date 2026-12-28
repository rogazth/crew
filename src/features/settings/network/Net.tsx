import type { CSSProperties, ReactNode } from "react";
import "./net.css";

const [WIDE, HIGH] = [340, 184];
/** Where the middle of each one around is, from the nearest. The line of each goes in at the side it is on. */
const SPOTS = [
  [48, 92],
  [292, 92],
  [92, 30],
  [248, 30],
  [92, 154],
  [248, 154],
] as const;

/**
 * Things that are one network: something in the middle, and lines to what it reaches. They come one by one, and something goes along the lines, once,
 * or for as long as it is `live`: all of them, or that of one, by its place. `apart`: there are no lines, for nothing is joined yet. `snug`: no
 * taller than how many there are.
 */
export function Net({ middle, around, live = false, apart = false, snug = false }: { middle: ReactNode; around: readonly ReactNode[]; live?: boolean | number; apart?: boolean; snug?: boolean }) {
  const [top, high] = !snug || around.length > 4 ? [0, HIGH] : around.length > 2 ? [0, 128] : [56, 72];
  return (
    <span aria-hidden data-live={live === true || undefined} style={{ width: WIDE, height: HIGH, marginTop: -top, marginBottom: top + high - HIGH }} className="net relative block max-w-full flex-none">
      <svg width={WIDE} height={HIGH} viewBox={`0 0 ${WIDE} ${HIGH}`} fill="none" className="absolute inset-0">
        {!apart &&
          around.slice(0, SPOTS.length).map((_, at) => {
            const [x, y] = SPOTS[at]!;
            const way = `M${x} ${y}C${(x + WIDE / 2) / 2} ${y} ${(x + WIDE / 2) / 2} ${HIGH / 2} ${WIDE / 2} ${HIGH / 2}`;
            return (
              <g key={at} style={{ "--turn": at } as CSSProperties}>
                <path d={way} className="net-line" pathLength={1} />
                <path d={way} className="net-goes" data-live={live === at || undefined} pathLength={1} />
              </g>
            );
          })}
      </svg>
      {around.slice(0, SPOTS.length).map((one, at) => (
        <span key={at} style={{ left: SPOTS[at]![0], top: SPOTS[at]![1], "--turn": at } as CSSProperties} className="net-one absolute grid place-items-center">
          {one}
        </span>
      ))}
      <span className="absolute inset-0 grid place-items-center">{middle}</span>
    </span>
  );
}
