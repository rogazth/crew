import { useState } from "react";
import { MenuItem } from "../../../kit/Menu";
import { useCentralMove, useIsCentral } from "../../../state/centralMove";
import { useMachinesSeen, type MachineNow } from "../../../state/machineList";
import { MakeCentral, MoveNote } from "./MakeCentral";

/** What makes a machine the Central one, from its page: in its menu, what is said there meanwhile, and what asks. */
export function useMakeCentral(machine: MachineNow) {
  const [open, setOpen] = useState(false);
  const several = useMachinesSeen().length > 1;
  const central = useIsCentral(machine.id);
  // One that is off could not take it, and there is one move at a time.
  const free = useCentralMove(({ acts, move }) => acts !== null && (move === null || move.state === "done"));
  const item = several && free && !central && machine.standing === "on" && (
    <MenuItem icon="server" onClick={() => setOpen(true)}>
      Make Central
    </MenuItem>
  );
  return { item, note: <MoveNote machine={machine} onOpen={() => setOpen(true)} />, asking: <MakeCentral machine={machine} open={open} onDone={() => setOpen(false)} /> };
}
