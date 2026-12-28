import { Button } from "../../../kit/Button";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { reconnect } from "../../../lib/client/registry";
import { useCentralMove, useIsCentral } from "../../../state/centralMove";
import type { MachineNow } from "../../../state/machineList";
import { DeviceCard } from "./DeviceCard";
import { MachineTile } from "./MachineTile";
import { useFigures } from "./figures";
import { RunsGlance } from "./RunsGlance";
import { UpdateButton } from "./UpdateButton";
import { UseFigures } from "./UseFigures";
import { useLine } from "./words";

/** One of the person's machines, in their list: which it is, how many services it runs and what it uses. */
export function MachineCard({ machine, here, from }: { machine: MachineNow; here: boolean; from: boolean }) {
  const said = useLine(machine, here);
  const { id, name, local, standing, newer, error } = machine;
  const move = useCentralMove((state) => (state.move?.to === id ? state.move.state : null));
  const { busy, waits } = said;
  const off = standing === "off" && !busy;
  const on = standing === "on" && !busy;
  const figures = useFigures(id, on);
  const central = useIsCentral(id);
  return (
    <DeviceCard
      id={id}
      name={name}
      tile={<MachineTile local={local} off={off} size={40} />}
      tag={central ? "Central" : undefined}
      line={move === "stuck" ? "Move not finished" : move === "going" ? "Moving Central here" : said.line}
      bad={said.bad || move === "stuck"}
      off={off}
      title={error ?? undefined}
      from={from}
      glance={on && <RunsGlance envId={id} />}
      end={
        busy || standing === "connecting" ? (
          <span className="grid size-7 place-items-center">
            <Spinner />
          </span>
        ) : newer ? (
          <UpdateButton machine={machine} waits={waits} />
        ) : off ? (
          <Button small aria-label={`Try ${name} again`} onClick={() => reconnect(id)}>
            Try again
          </Button>
        ) : (
          <Icon name="chevron-right" size={14} className="mr-1 text-faint" />
        )
      }
    >
      {figures.length > 0 && <UseFigures figures={figures} />}
    </DeviceCard>
  );
}
