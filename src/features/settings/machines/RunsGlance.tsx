import { Thing } from "../../../kit/Thing";
import { useRunsOn } from "../../../state/machineRuns";

/** How many services a machine runs now. Nothing of one that runs none. */
export function RunsGlance({ envId }: { envId: string }) {
  const count = useRunsOn(envId).length;
  if (count === 0) return null;
  return (
    <span className="flex flex-none items-center gap-1.5 text-label text-t2 tabular-nums">
      <Thing name="services" size={15} />
      {count === 1 ? "1 service" : `${count} services`}
    </span>
  );
}
