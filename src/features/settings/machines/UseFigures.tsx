import { UseChartBar } from "../../../kit/UseChartBar";
import { UseChartPlot } from "../../../kit/UseChartPlot";
import { percent } from "../../../lib/machineUse";
import { COLOURS, type Figure } from "./figures";

/** How much a machine uses, at a glance: the amounts large, and how each has gone. The room is there before them. */
export function UseFigures({ figures }: { figures: readonly Figure[] }) {
  return (
    <div className="grid auto-cols-fr grid-flow-col gap-2 [--under:color-mix(in_srgb,var(--card),var(--t1)_4%)]">
      {figures.map(({ name, share, points, top }) => (
        <div
          key={name}
          role="meter"
          aria-label={name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={share === null ? undefined : Math.round(share * 100)}
          className="flex min-w-0 flex-col gap-1 rounded-r2 bg-box px-3 pt-2.5 pb-3"
        >
          <span className="text-label text-t3">{name}</span>
          <span className="flex flex-col gap-x-4 gap-y-2 @min-[620px]:h-9 @min-[620px]:flex-row @min-[620px]:items-center">
            <span className="h-8 flex-none text-title font-medium text-t1 tabular-nums @min-[620px]:w-15">{share !== null && percent(share)}</span>
            <span className={`relative flex h-8 min-w-0 items-center @min-[620px]:h-9 @min-[620px]:flex-1 ${COLOURS[name]}`}>
              {share !== null && (points ? <UseChartPlot points={points} top={top!} /> : <UseChartBar share={share} className="h-2 w-full" />)}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
