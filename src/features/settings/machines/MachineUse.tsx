import { useEffect, type ReactNode } from "react";
import { UseChart } from "../../../kit/UseChart";
import { UseChartBar } from "../../../kit/UseChartBar";
import { cpuPoints, memoryPoints, percent, usedSaid } from "../../../lib/machineUse";
import { useMachineUse, watchMachineUse } from "../../../state/machineUse";
import { COLOURS, type FigureName as Name } from "./figures";

/** What a machine uses of itself, now and in the last hours. Nothing, where it can't say. */
export function MachineUse({ envId }: { envId: string }) {
  useEffect(() => watchMachineUse(envId), [envId]);
  const use = useMachineUse((state) => state.of[envId]);
  const disk = useMachineUse((state) => state.diskOf?.(envId));
  if (!use) return null;
  const { samples, load } = use;
  const last = samples.at(-1);
  const [cpu, memory] = [cpuPoints(samples), memoryPoints(samples)];
  // As its own first reading is on its way.
  if (!last)
    return (
      <p role="status" className="mt-6 text-t3">
        No readings yet
      </p>
    );
  return (
    <div className="mt-7 grid flex-none grid-cols-[minmax(0,1fr)] gap-3 @min-[620px]:grid-cols-2">
      <Amount name="CPU" share={cpu.at(-1)!.share} fact={load && `Load ${load.now.toFixed(1)} on ${load.cpus} ${load.cpus === 1 ? "core" : "cores"}`}>
        <UseChart label="CPU" points={cpu} className={COLOURS.CPU} />
      </Amount>
      {memory.length > 0 && (
        <Amount name="Memory" share={memory.at(-1)!.share} fact={usedSaid(last.memUsed, last.memTotal)}>
          <UseChart label="Memory" points={memory} className={COLOURS.Memory} />
        </Amount>
      )}
      {disk && (
        <Amount name="Disk" share={disk.used / disk.total} fact={usedSaid(disk.used, disk.total)} wide>
          <UseChartBar label="Disk" share={disk.used / disk.total} className={`h-3 ${COLOURS.Disk}`} />
        </Amount>
      )}
    </div>
  );
}

type AmountProps = { name: Name; share: number; fact: string | null; /** It has a line of its own. */ wide?: boolean; children: ReactNode };

/** One of them: how much, of how much, and how it is drawn. */
function Amount({ name, share, fact, wide = false, children }: AmountProps) {
  return (
    <div role="group" aria-label={name} className={`flex flex-col rounded-r3 bg-card p-4 shadow-lift ${wide ? "gap-3 @min-[620px]:col-span-2" : "gap-4"}`}>
      <div className="flex flex-col gap-1">
        <h2 className="font-medium text-t2">{name}</h2>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-title font-medium text-t1 tabular-nums">{percent(share)}</span>
          <span className="min-w-0 text-label text-t3 tabular-nums">{fact}</span>
        </div>
      </div>
      {children}
    </div>
  );
}
