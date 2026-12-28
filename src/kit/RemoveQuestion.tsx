import { Menu } from "@base-ui/react/menu";
import { useEffect, useRef } from "react";
import { Asking } from "./Asking";
import { Button } from "./Button";

type RemoveQuestionProps = {
  /** What it is of. */
  of: string;
  /** What deleting it is called, when it is not that. */
  verb?: string;
  /** What goes with it, and what stays. */
  fact?: string | undefined;
  /** What went wrong as it was deleted, said where it was asked. */
  problem?: string | undefined;
  busy: boolean;
  onRemove: () => void;
};

/** Before what can't be undone, in the place of the lines of the menu that asked for it. */
export function RemoveQuestion({ of, verb = "Delete", fact, problem, busy, onRemove }: RemoveQuestionProps) {
  return (
    <Asking question={`${verb} ${of}?`} {...(fact && { fact })} problem={problem}>
      <CancelLine />
      <Menu.Item nativeButton closeOnClick={false} render={<Button small busy={busy} />} onClick={onRemove}>
        <span className="text-bad">{verb}</span>
      </Menu.Item>
    </Asking>
  );
}

/** The way out of the question. The keys go to it as it shows: the line they were on is where Delete is now. */
function CancelLine() {
  const line = useRef<HTMLElement>(null);
  // Not as it is drawn: the menu has to count it first, or its arrows start from another line.
  useEffect(() => line.current?.focus(), []);
  return (
    <Menu.Item nativeButton ref={line} render={<Button small look="quiet" />}>
      Cancel
    </Menu.Item>
  );
}
