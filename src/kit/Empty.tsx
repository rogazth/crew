import type { ReactNode } from "react";

/** A place with nothing to show yet. */
export function Empty({ lead, title, children }: { lead: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 pb-[8vh] text-center text-t3">
      <span className="mb-2 grid size-11 place-items-center rounded-r3 bg-box text-t2">{lead}</span>
      <strong className="max-w-full truncate font-medium text-t1">{title}</strong>
      {children}
    </div>
  );
}
