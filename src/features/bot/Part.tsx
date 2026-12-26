import type { ReactNode } from "react";
import { Button } from "../../kit/Button";

type PartProps = {
  name: string;
  /** Beside its name: what is to know of what it shows. */
  mark?: ReactNode;
  /** What is added to it, at the end of its line. */
  add?: ReactNode;
  /** Shows the rest, when this is not all. */
  onAll?: (() => void) | null;
  children?: ReactNode;
};

/** A part of the profile: its name, and the last of what it holds. */
export function Part({ name, mark, add, onAll, children }: PartProps) {
  return (
    <section aria-label={name} className="mt-9 flex flex-none flex-col gap-2.5">
      <div className="flex h-7 items-center gap-2">
        <h2 className="text-head font-strong text-t1">{name}</h2>
        {mark}
        <span className="flex-1" />
        {onAll && (
          <Button small look="quiet" className="last:-mr-2.5" aria-label={`See all, ${name.toLowerCase()}`} onClick={onAll}>
            See all
          </Button>
        )}
        {add}
      </div>
      {children}
    </section>
  );
}
