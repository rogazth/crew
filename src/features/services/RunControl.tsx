import { Popover } from "@base-ui/react/popover";
import { useRef } from "react";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { DrawerHead } from "../../kit/DrawerHead";
import { Icon } from "../../kit/Icon";
import { MenuHead, MenuItem } from "../../kit/Menu";
import { More } from "../../kit/More";
import { POPUP, placed } from "../../kit/popup";
import type { Service } from "../../lib/services";
import { commandEverywhere, commandRun, deleteService, runKey, useServicesAsked } from "../../state/services";
import { RunLine } from "./RunLine";
import { liveSpots, shownSpots, useSpots, type Spot } from "./runs";

const WORDS = ["Start", "Stop", "Stop all"];

type RunControlProps = {
  service: Service;
  disabled: boolean;
  /** There are changes to it that are not saved: what would run it without them waits, and it can be stopped. */
  held?: boolean;
  /** On its own page what gets it running is the main button. */
  page?: boolean;
};

/** What runs a service and stops it, as one group of buttons. Stop is where Start was, as wide. With more than one place to run in, an arrow
 *  has them all. In the list of a phone it is only its icon, and the name has the width. The rest is in its ⋯, the last: always the same lines, so what cannot be done now is off and not gone. */
export function RunControl({ service, disabled, held = false, page = false }: RunControlProps) {
  const spots = useSpots(service);
  const arrow = useRef<HTMLButtonElement>(null);
  const { id, name } = service;
  const problem = useServicesAsked((state) => state.problems[id]);
  const live = liveSpots(spots);
  const on = live.length > 0;
  const all = live.length > 1;
  const word = all ? "Stop all" : on ? "Stop" : "Start";
  // One that fell is what is started again, before the main folder.
  const { place, standing } = live[0] ?? shownSpots(spots)[0] ?? spots[0]!;
  const command = (does: "stop" | "restart") => (all ? commandEverywhere(id, does) : void commandRun(id, place, does));
  const several = spots.length > 1;
  const again = live.some((spot) => spot.standing === "restarting");
  const stopping = on && live.every((spot) => spot.standing === "stopping");
  return (
    <ButtonGroup look={page && !held && !on && !disabled ? "main" : "raised"}>
      <GroupButton
        icon={again ? "restart" : on ? "stop" : "play"}
        turns={again}
        label={`${word} ${name}`}
        words={several ? WORDS : WORDS.slice(0, 2)}
        folds={page ? false : "phone"}
        busy={stopping}
        disabled={disabled || (held && !on)}
        onClick={() => (on ? command("stop") : void commandRun(id, place, "start"))}
      >
        {word}
      </GroupButton>
      {several && (
        <Popover.Root>
          <Popover.Trigger ref={arrow} disabled={disabled} render={<GroupButton icon="chevron-down" label={`Where ${name} runs`} data-tip="Where it runs" />} />
          <Popover.Portal>
            {/* Under the whole group, as its menu: in a narrow side it stays inside. */}
            <Popover.Positioner {...placed()} anchor={() => arrow.current?.parentElement ?? null} align="end" sideOffset={6} collisionPadding={8} className="no-drag z-40">
              <Popover.Popup aria-label={`Where ${name} runs`} className={`${POPUP} max-w-80 min-w-56`}>
                <DrawerHead />
                <MenuHead>Runs in</MenuHead>
                <div className="flex max-h-72 flex-col overflow-y-auto [scrollbar-width:none]">
                  {spots.map((spot) => (
                    <SpotLine key={spot.place ?? ""} id={id} spot={spot} held={held} />
                  ))}
                </div>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
      <More of={name} problem={problem} disabled={disabled} onRemove={() => deleteService(id)}>
        {!all && standing === "paused" && (
          <MenuItem icon="play" onClick={() => void commandRun(id, place, "resume")}>
            Resume
          </MenuItem>
        )}
        <MenuItem icon="restart" disabled={!on || held || stopping} onClick={() => command("restart")}>
          {all ? "Restart all" : "Restart"}
        </MenuItem>
      </More>
    </ButtonGroup>
  );
}

function SpotLine({ id, spot: { place, name, standing }, held }: { id: string; spot: Spot; held: boolean }) {
  const problem = useServicesAsked((state) => state.problems[runKey(id, place)]);
  return (
    <RunLine
      name={name}
      of={`in ${name}`}
      picture={<Icon name={place === null ? "folder" : "worktree"} size={15} className="text-t3" />}
      title={place ?? undefined}
      standing={standing}
      held={held}
      problem={problem}
      onRun={(command) => void commandRun(id, place, command)}
    />
  );
}
