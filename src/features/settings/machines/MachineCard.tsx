import { Button } from "../../../kit/Button";
import { Icon } from "../../../kit/Icon";
import { sayCut } from "../../../kit/sayCut";
import { Spinner } from "../../../kit/Signal";
import { Tag } from "../../../kit/Tag";
import { useLanding } from "../../../kit/useLanding";
import { reconnect } from "../../../lib/client/registry";
import { useCentralMove, useIsCentral } from "../../../state/centralMove";
import type { MachineNow } from "../../../state/machineList";
import { goInSettings } from "../../../state/settings";
import { MachineTile } from "./MachineTile";
import { useFigures } from "./figures";
import { RunsGlance } from "./RunsGlance";
import { UpdateButton } from "./UpdateButton";
import { UseFigures } from "./UseFigures";
import { useLine } from "./words";

/** One of the person's machines, in their list: which it is, how many services it runs and what it uses. One that is off lies flat. */
export function MachineCard({ machine, here, from }: { machine: MachineNow; here: boolean; from: boolean }) {
  const open = useLanding<HTMLButtonElement>(from);
  const said = useLine(machine, here);
  const { id, name, local, standing, newer, error } = machine;
  const move = useCentralMove((state) => (state.move?.to === id ? state.move.state : null));
  const { busy, waits } = said;
  const bad = said.bad || move === "stuck";
  const line = move === "stuck" ? "Move not finished" : move === "going" ? "Moving Central here" : said.line;
  const off = standing === "off" && !busy;
  const on = standing === "on" && !busy;
  const figures = useFigures(id, on);
  const central = useIsCentral(id);
  return (
    <div role="listitem" title={error ?? undefined} className={`relative flex min-w-0 flex-col gap-3.5 rounded-r3 p-3.5 ${off ? "bg-frame shadow-[0_0_0_0.5px_var(--edge)]" : "bg-card shadow-lift"}`}>
      <button
        ref={open}
        type="button"
        aria-label={name}
        onPointerEnter={({ currentTarget }) => sayCut(currentTarget.parentElement!.querySelector("[data-line]")!, currentTarget)}
        className="absolute inset-0 rounded-r3 transition-colors duration-120 hover:bg-hover"
        onClick={() => goInSettings(id)}
      />
      {/* Over what opens it, and letting it through but for the control. In the dark, what stands on a card is lit one step more. */}
      <div className="pointer-events-none relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-3 [--card:var(--raised)] [&_button]:pointer-events-auto">
        <MachineTile local={local} off={off} size={40} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className={`truncate font-medium ${off ? "text-t2" : "text-t1"}`}>{name}</span>
            {central && <Tag>Central</Tag>}
          </span>
          <span data-line className={`truncate text-label ${bad ? "text-bad" : "text-t3"}`}>
            {line}
          </span>
        </span>
        {on && (
          <span className="order-last basis-full empty:hidden @min-[620px]:order-none @min-[620px]:basis-auto">
            <RunsGlance envId={id} />
          </span>
        )}
        {busy || standing === "connecting" ? (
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
        )}
      </div>
      {figures.length > 0 && (
        <div className="pointer-events-none relative">
          <UseFigures figures={figures} />
        </div>
      )}
    </div>
  );
}
