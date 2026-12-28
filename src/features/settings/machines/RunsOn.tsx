import { useState } from "react";
import { Button } from "../../../kit/Button";
import { PagePart } from "../../../kit/Page";
import { sayCut } from "../../../kit/sayCut";
import { Thing } from "../../../kit/Thing";
import { useRunsOn, useStanding, type ServiceRun } from "../../../state/machineRuns";
import { commandRun } from "../../../state/services";
import { useWorkspaces } from "../../../state/workspaces";

/** How many are seen at first. */
const FIRST = 6;

/** The services that spend the machine now, each with the way to stop it. Nothing, where none runs. */
export function RunsOn({ envId }: { envId: string }) {
  const runs = useRunsOn(envId);
  const [all, setAll] = useState(false);
  if (runs.length === 0) return null;
  // One more is shown sooner than said.
  const many = runs.length > FIRST + 1;
  return (
    <PagePart
      name="Services running"
      actions={
        many && (
          <Button small look="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${runs.length}`}
          </Button>
        )
      }
    >
      <div role="list" aria-label="Services running" className="grid grid-cols-[minmax(0,1fr)] gap-3 @min-[620px]:grid-cols-2">
        {(many && !all ? runs.slice(0, FIRST) : runs).map((run) => (
          <ServiceRow key={`${run.service.id} ${run.place}`} run={run} />
        ))}
      </div>
    </PagePart>
  );
}

/** One of them: which, where, and the command it runs. */
function ServiceRow({ run }: { run: ServiceRun }) {
  const { service, place } = run;
  const workspace = useWorkspaces((state) => state.list.find(({ id }) => id === service.workspaceId)?.name);
  const { standing, problem } = useStanding(run);
  return (
    <div role="listitem" className="flex min-w-0 flex-col gap-2.5 rounded-r3 bg-card p-3 shadow-lift">
      <div className="flex min-w-0 items-center gap-3 [--card:var(--raised)]">
        <span className="grid size-9 flex-none place-items-center rounded-r2 bg-box">
          <Thing name="services" size={20} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span onPointerEnter={(event) => sayCut(event.currentTarget)} className="truncate font-medium text-t1">
            {service.name}
          </span>
          <span className="truncate text-label text-t3">{[workspace, place?.split("/").at(-1)].filter(Boolean).join(", ")}</span>
        </span>
        <Button small busy={standing === "stopping"} aria-label={`Stop ${service.name}`} onClick={() => void commandRun(service.id, place, "stop")}>
          Stop
        </Button>
      </div>
      <span role={problem ? "alert" : undefined} onPointerEnter={(event) => sayCut(event.currentTarget)} className={`truncate text-label ${problem ? "text-bad" : "text-t2"}`}>
        {problem ?? service.command}
      </span>
    </div>
  );
}
