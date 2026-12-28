import type { ReactNode } from "react";
import { Drawing, type DrawingName } from "../drawings/Drawing";

/** Something of the person's that is not here yet, and the one button that brings it. `still`: something is over it. */
export const Banner = ({ of, title, still, children }: { of: DrawingName; title: string; still: boolean; children: ReactNode }) => (
  <section aria-label={title} className="relative flex h-32 flex-none items-center overflow-hidden rounded-r3 bg-card pl-5 shadow-lift">
    <div className="relative z-1 flex w-1/2 flex-col items-start gap-3 [--card:var(--raised)]">
      <h2 className="font-medium text-pretty text-t1">{title}</h2>
      {children}
    </div>
    {/* What it is about stands on its lower edge, which cuts it. */}
    <div className="absolute top-0 right-0">
      <Drawing of={of} still={still} />
    </div>
  </section>
);
