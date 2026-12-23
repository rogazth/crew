// The clip on the composer while machines bring a workspace's repositories: on which. It only says so, and is gone once
// they are done. What failed is not here: the machine says it when it is picked (StartStatus.tsx), and how each
// repository goes is in the workspace's settings.
import { useMachineSetup, useStartMachines } from "../../hooks/useStartMachine";
import { LOCAL } from "../../lib/client/route";
import { settingUp, settingUpText } from "../../lib/startMachine";
import { ClipDock } from "./ComposerParts";
import { busyMark } from "./StartNotice";

/** `roomy`: what is over the composer moves up for it, as a first screen's badges do. */
export function SetupClip({ workspaceId, roomy = false }: { workspaceId: string; roomy?: boolean }) {
  const { machines } = useStartMachines(workspaceId, LOCAL);
  const { busy } = useMachineSetup(workspaceId);
  const underWay = settingUp(machines, busy);
  const room = roomy ? { "data-roomy": "" } : {};
  if (underWay.length === 0) {
    return (
      <ClipDock {...room}>
        <div aria-hidden className="ds-clip" data-empty />
      </ClipDock>
    );
  }
  return (
    <ClipDock {...room}>
      <div
        data-setup-clip
        // Which ones, when the line only counts them.
        title={underWay.length > 1 ? underWay.map((machine) => machine.name).join(", ") : undefined}
        className="ds-clip"
      >
        <div className="flex h-[30px] w-full min-w-0 shrink-0 items-center gap-2 px-2 whitespace-nowrap">
          <span className="grid size-4 shrink-0 place-items-center">{busyMark}</span>
          <span role="status" className="min-w-0 flex-1 truncate">
            {settingUpText(underWay)}
          </span>
        </div>
      </div>
    </ClipDock>
  );
}
