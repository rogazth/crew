import { Popover } from "@base-ui/react/popover";
import { useRef, useState } from "react";
import { Asking } from "./Asking";
import { Button } from "./Button";
import type { IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { besideIt } from "./passFocus";
import { PopCard } from "./PopCard";

type AskFirstProps = {
  /** Null: words alone, and `named`. */
  icon: IconName | null;
  label: string;
  /** The button says what it does in words, at the start of a foot: its icon is at the edge of what is over it, and what it asks starts where it does. */
  named?: boolean;
  question: string;
  /** What goes with it, and what stays. */
  fact?: string | undefined;
  /** What the answer that goes on says. */
  yes: string;
  /** What went wrong as it was done, said where it was asked. */
  problem?: string | undefined;
  disabled?: boolean;
  onYes: () => Promise<unknown>;
};

/** A button for what can't be undone: it asks, in the same place. */
export function AskFirst({ icon, label, named = false, question, fact, yes, problem, disabled = false, onYes }: AskFirstProps) {
  const [step, setStep] = useState<"ask" | "tried" | "busy">("ask");
  const button = useRef<HTMLButtonElement>(null);
  const go = async () => {
    const next = besideIt(button.current!);
    setStep("busy");
    await onYes();
    setStep("tried");
    // What it was on may have gone with it.
    requestAnimationFrame(() => button.current ?? next?.focus({ preventScroll: true }));
  };
  return (
    <Popover.Root onOpenChange={(open) => open && setStep("ask")}>
      <Popover.Trigger ref={button} disabled={disabled} render={icon === null ? <Button small look="quiet" className="-ml-2.5" children={label} /> : named ? <Button small look="quiet" icon={icon} className="-ml-[11.3px]" children={label} /> : <IconButton icon={icon} label={label} />} />
      <PopCard label={question} align={named ? "start" : "end"}>
        <Asking question={question} {...(fact && { fact })} problem={step === "tried" ? problem : undefined}>
          <Popover.Close render={<Button small look="quiet" />}>Cancel</Popover.Close>
          <Button small busy={step === "busy"} onClick={() => void go()}>
            <span className="text-bad">{yes}</span>
          </Button>
        </Asking>
      </PopCard>
    </Popover.Root>
  );
}
