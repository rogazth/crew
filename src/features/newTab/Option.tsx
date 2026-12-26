import type { ComponentProps, ReactNode } from "react";

type OptionProps = {
  /** What leads it, on a small soft square. */
  lead: ReactNode;
  name: string;
  /** What its end shows: its light. */
  end?: ReactNode;
  /** The one the keys are on, or the pointer. */
  lit?: boolean;
  /** It can't be picked now. */
  off?: boolean;
};

/** A row of the new tab's cards: one line, as low as the design's, where the kit's own row (Card.tsx) grows with its name. */
export function Option({ lead, name, end, lit = false, off = false, ...rest }: OptionProps & Omit<ComponentProps<"div">, keyof OptionProps>) {
  return (
    <div
      role="option"
      aria-selected={lit}
      aria-disabled={off || undefined}
      data-lit={lit || undefined}
      title={name}
      className="group/row relative flex h-10 scroll-my-4 gap-2.5 rounded-r2 px-2 lit:z-1 lit:bg-lit"
      {...rest}
    >
      <span className={`grid size-6.5 flex-none place-items-center self-center rounded-r2 bg-box text-t2 ${off ? "opacity-60" : ""}`}>{lead}</span>
      {/* The line over it starts where the names do, and goes while it or the row before is lit. */}
      <span className="flex min-w-0 flex-1 items-center gap-3 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-lit/row:shadow-none">
        <span className={`min-w-0 flex-1 truncate font-medium ${off ? "text-t3" : "text-t1"}`}>{name}</span>
        {end}
      </span>
    </div>
  );
}
