import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Asking } from "../../../kit/Asking";
import { Button } from "../../../kit/Button";
import { MenuItem } from "../../../kit/Menu";
import { PopCard } from "../../../kit/PopCard";
import type { MachineNow } from "../../../state/machineList";
import { doToMachine, workingOn } from "../../../state/machineWork";

/** Starts the service on it again, not the machine. One that does not answer may only need that. With chats at work, it asks first. */
export function useRestart({ id, name }: MachineNow, anchor: HTMLElement | null) {
  const [working, setWorking] = useState<number | null>(null);
  const press = async () => {
    const count = await workingOn(id);
    if (count > 0) setWorking(count);
    else void doToMachine(id, "restart");
  };
  const item = (
    <MenuItem icon="restart" onClick={() => void press()}>
      Restart
    </MenuItem>
  );
  // Apart from its menu, which is gone by the time it asks.
  const asking = (
    <Popover.Root open={working !== null} onOpenChange={(open) => !open && setWorking(null)}>
      <PopCard label={`Restart ${name}?`} anchor={anchor} align="end">
        <Asking question={working === 1 ? `A chat is at work on ${name}` : `${working} chats are at work on ${name}`} fact={`Only its background service restarts, and that cuts ${working === 1 ? "it" : "them"} short.`}>
          <Button
            small
            onClick={() => {
              setWorking(null);
              void doToMachine(id, "restart");
            }}
          >
            Restart now
          </Button>
        </Asking>
      </PopCard>
    </Popover.Root>
  );
  return { item, asking };
}
