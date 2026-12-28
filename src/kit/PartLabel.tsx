import type { ReactNode } from "react";

/** The quiet name over a part of a page, with what is done to all of it at its end. What is `beside` the name
 *  takes the room between them, and may be taller than the line: it makes it no higher. */
export function PartLabel({ name, beside, children }: { name: string; beside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-4 items-center">
      <h2 className="flex-none text-label font-medium text-t2">
        {name}
      </h2>
      <div className="ml-3 min-w-0 flex-1">{beside}</div>
      {children}
    </div>
  );
}
