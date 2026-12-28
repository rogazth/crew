import { Menu } from "@base-ui/react/menu";
import { useRef, useState, type ReactNode } from "react";
import { GroupButton } from "./ButtonGroup";
import { MenuItem, MenuLine, MenuPopup } from "./Menu";
import { besideIt } from "./passFocus";
import { RemoveQuestion } from "./RemoveQuestion";

type MoreProps = {
  /** What it is of. */
  of: string;
  /** What went wrong as it was deleted, said where it was asked. */
  problem?: string | undefined;
  disabled?: boolean;
  /** What deleting it is called, when it is not that. */
  verb?: string;
  /** What goes with it, and what stays. */
  fact?: string | undefined;
  onRemove: () => Promise<unknown>;
  /** The rest of its lines. */
  children: ReactNode;
};

/** The ⋯ at the end of a group of buttons: what is done now and then, and the way to delete it. That can't be undone, so it asks, in the same place. */
export function More({ of, problem, disabled = false, verb = "Delete", fact, onRemove, children }: MoreProps) {
  const [step, setStep] = useState<"lines" | "ask" | "tried" | "busy">("lines");
  const button = useRef<HTMLButtonElement>(null);
  const remove = async () => {
    const next = besideIt(button.current!);
    setStep("busy");
    await onRemove();
    setStep("tried");
    // Its card went with it: the keys go on from the next one.
    requestAnimationFrame(() => button.current ?? next?.focus({ preventScroll: true }));
  };
  return (
    <Menu.Root modal={false} onOpenChange={(open) => open && setStep("lines")}>
      <Menu.Trigger ref={button} disabled={disabled} render={<GroupButton icon="more" label={`More for ${of}`} data-tip="More" />} />
      <MenuPopup align="end" page={step === "lines" ? undefined : { name: verb, onBack: () => setStep("lines") }}>
        {step === "lines" ? (
          <>
            {children}
            <MenuLine />
            <MenuItem icon="delete" bad closeOnClick={false} onClick={() => setStep("ask")}>
              {verb}
            </MenuItem>
          </>
        ) : (
          <RemoveQuestion of={of} verb={verb} fact={fact} problem={step === "tried" ? problem : undefined} busy={step === "busy"} onRemove={() => void remove()} />
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
