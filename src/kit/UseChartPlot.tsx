import { useId } from "react";
import { placeIn, SIDE, stretches, type Point } from "../lib/machineUse";

/** Readings as one line over what it fills, in the colour of the text it stands in. A reading alone is a point with how high it is across. */
export function UseChartPlot({ points, top }: { points: readonly Point[]; top: number }) {
  const fill = useId();
  const { x, y } = placeIn(points, top);
  const last = points.at(-1);
  if (!last) return null;
  const dot = (point: Point) => (
    <span
      key={point.at}
      className="absolute size-2 -translate-1/2 rounded-full bg-current shadow-[0_0_0_2px_var(--under,var(--card))]"
      style={{ left: `${x(point)}%`, top: `${y(point)}%` }}
    />
  );
  if (points.length === 1)
    return (
      <span aria-hidden className="absolute inset-0">
        <span className="absolute inset-x-0 border-t border-dashed border-current opacity-45" style={{ top: `${y(last)}%` }} />
        {dot(last)}
      </span>
    );
  const parts = stretches(points);
  return (
    <span aria-hidden className="absolute inset-0">
      <svg viewBox={`0 0 ${SIDE} ${SIDE}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={Math.min(...points.map(y))} y2={SIDE}>
          <stop offset="0" stopColor="currentColor" stopOpacity={0.3} />
          <stop offset="1" stopColor="currentColor" stopOpacity={0.02} />
        </linearGradient>
        {parts
          .filter((part) => part.length > 1)
          .map((part) => {
            const line = part.map((one) => `${x(one).toFixed(2)} ${y(one).toFixed(2)}`).join("L");
            return (
              <g key={part[0]!.at}>
                <path d={`M${x(part[0]!)} ${SIDE}L${line}L${x(part.at(-1)!)} ${SIDE}Z`} fill={`url(#${fill})`} />
                <path d={`M${line}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </g>
            );
          })}
      </svg>
      {/* Round only out of what is pulled. */}
      {parts.filter((part) => part.length === 1).map(([one]) => dot(one!))}
    </span>
  );
}
