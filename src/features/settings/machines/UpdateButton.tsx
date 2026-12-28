import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Asking } from "../../../kit/Asking";
import { Button } from "../../../kit/Button";
import { PopCard } from "../../../kit/PopCard";
import type { MachineNow } from "../../../state/machineList";
import { doToMachine, stopWaiting, updateWhenIdle, workingOn } from "../../../state/machineWork";

/** Brings a machine's Crew up to this one's. It stops what works there for a moment, so with chats at work it asks whether to wait for them. */
export function UpdateButton({ machine: { id, name }, small = true, waits }: { machine: MachineNow; small?: boolean; waits: boolean }) {
  const [working, setWorking] = useState<number | null>(null);
  const [looking, setLooking] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  if (waits)
    return (
      <Button small={small} aria-label={`Do not update ${name}`} onClick={() => void stopWaiting(id)}>
        Cancel
      </Button>
    );
  const press = async () => {
    setLooking(true);
    const count = await workingOn(id);
    setLooking(false);
    if (count > 0) setWorking(count);
    else void doToMachine(id, "update");
  };
  const answer = (act: (envId: string) => unknown) => {
    setWorking(null);
    void act(id);
  };
  return (
    <>
      <Button ref={setButton} small={small} look={small ? "raised" : "main"} busy={looking} aria-label={`Update ${name}`} onClick={() => void press()}>
        Update
      </Button>
      <Popover.Root open={working !== null} onOpenChange={(open) => !open && setWorking(null)}>
        <PopCard label={`Update ${name}?`} anchor={button} align="end">
          <Asking question={working === 1 ? `A chat is at work on ${name}` : `${working} chats are at work on ${name}`} fact="An update now cuts them short.">
            <Button small look="quiet" onClick={() => answer((envId) => doToMachine(envId, "update"))}>
              Update now
            </Button>
            <Button small onClick={() => answer(updateWhenIdle)}>
              Wait for them
            </Button>
          </Asking>
        </PopCard>
      </Popover.Root>
    </>
  );
}
