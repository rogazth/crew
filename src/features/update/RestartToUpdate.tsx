import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Asking } from "../../kit/Asking";
import { Button } from "../../kit/Button";
import { PopCard } from "../../kit/PopCard";
import { atWorkHere, cutBy, restartToUpdate, useUpdate } from "../../state/update";

/** Puts the version that is ready in place. With something at work here, it says first what comes of it. */
export function RestartToUpdate({ look, className, children }: { look: "main" | "quiet"; className?: string; children: string }) {
  const [cut, setCut] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const restarting = useUpdate(({ now }) => now?.phase === "restarting");
  const press = async () => {
    setLooking(true);
    const said = cutBy(await atWorkHere());
    setLooking(false);
    if (said) setCut(said);
    else restartToUpdate();
  };
  return (
    <>
      <Button ref={setButton} small look={look} busy={looking || restarting} {...(className && { className })} onClick={() => void press()}>
        {children}
      </Button>
      <Popover.Root open={cut !== null} onOpenChange={(open) => !open && setCut(null)}>
        <PopCard label="Restart to update?" anchor={button} align="end">
          <Asking question="Restart to update?" fact={cut ?? ""}>
            <Button
              small
              onClick={() => {
                setCut(null);
                restartToUpdate();
              }}
            >
              Restart now
            </Button>
          </Asking>
        </PopCard>
      </Popover.Root>
    </>
  );
}
