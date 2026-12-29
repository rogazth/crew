import { Popover } from "@base-ui/react/popover";
import { useRef } from "react";
import { Asking } from "./Asking";
import { Button } from "./Button";
import { DrawerHead } from "./DrawerHead";
import { POPUP, placed } from "./popup";

type CancelEditProps = {
  question: string;
  /** Whether there is something typed to ask about, once it is being left. */
  asking: boolean;
  /** Where the question lines up with the buttons it is asked under. */
  align?: "start" | "end";
  onLeave: () => void;
  onStay: () => void;
  onDiscard: () => void;
};

/** Cancel. With something typed it asks first, whatever way out was taken: this button, the way back, or Escape. */
export function CancelEdit({ question, asking, align = "end", onLeave, onStay, onDiscard }: CancelEditProps) {
  const button = useRef<HTMLButtonElement>(null);
  // Under both ways out, so it stays inside the form however narrow that is.
  const buttons = () => button.current?.parentElement ?? null;
  return (
    <Popover.Root open={asking} onOpenChange={(open) => (open ? onLeave() : onStay())}>
      <Popover.Trigger ref={button} render={<Button look="quiet" />}>Cancel</Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...placed()} anchor={buttons} align={align} sideOffset={6} collisionPadding={8} className="no-drag z-40">
          {/* Once it is discarded there is no button to go back to, and the page takes the keys. */}
          <Popover.Popup aria-label={question} finalFocus={() => button.current !== null} className={POPUP}>
            <DrawerHead />
            <Asking question={question}>
              <Popover.Close render={<Button small look="quiet" />}>Keep editing</Popover.Close>
              <Button small onClick={onDiscard}>
                <span className="text-bad">Discard</span>
              </Button>
            </Asking>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
