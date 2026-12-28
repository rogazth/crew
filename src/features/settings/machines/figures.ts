import { useEffect } from "react";
import { cpuPoints, memoryPoints, topOf, type MachineSample, type Point } from "../../../lib/machineUse";
import { useMachineUse, watchMachineUse } from "../../../state/machineUse";

export type FigureName = "CPU" | "Memory" | "Disk";

/** Each has its own colour everywhere: it says which it is, and nothing of how much. */
export const COLOURS: Record<FigureName, string> = { CPU: "text-use-cpu", Memory: "text-use-memory", Disk: "text-use-disk" };

/** `share`: null until it is read. `points`: its last half hour, for what is read again and again; `top`, how high they are drawn. */
export type Figure = { name: FigureName; share: number | null; points?: readonly Point[]; top?: number };

/** Half an hour of readings. */
const LAST = 60;
const lately = (samples: readonly MachineSample[]) => samples.slice(-LAST);

/** All machines are drawn as high as the one that needs the most, so that they are compared. */
const useTop = (pointsOf: typeof cpuPoints) => useMachineUse(({ of }) => Math.max(...Object.values(of).map((use) => (use ? topOf(pointsOf(lately(use.samples))) : 0))));

/** How much a machine uses of each thing it is known of. None, of one that is not on or can't say. */
export function useFigures(envId: string, on: boolean): readonly Figure[] {
  useEffect(() => (on ? watchMachineUse(envId) : undefined), [envId, on]);
  const use = useMachineUse((state) => state.of[envId]);
  const disk = useMachineUse((state) => state.diskOf?.(envId));
  const [cpuTop, memoryTop] = [useTop(cpuPoints), useTop(memoryPoints)];
  if (!on || use === null) return [];
  const samples = lately(use?.samples ?? []);
  const [cpu, memory] = [cpuPoints(samples), memoryPoints(samples)];
  return [
    { name: "CPU", share: cpu.at(-1)?.share ?? null, points: cpu, top: cpuTop },
    ...(samples.length === 0 || memory.length > 0 ? ([{ name: "Memory", share: memory.at(-1)?.share ?? null, points: memory, top: memoryTop }] as const) : []),
    ...(disk ? ([{ name: "Disk", share: disk.used / disk.total }] as const) : []),
  ];
}
