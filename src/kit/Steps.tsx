import type { ReactNode } from "react";
import { slides } from "./slides";

/** Where the steps are: one goes to a side as the next one comes from the other. */
export function StepStage({ of, back, children }: { /** Which step it is. */ of: string; /** It is come back to. */ back: boolean; children: ReactNode }) {
  return (
    <div data-back={back || undefined} className="relative overflow-x-clip">
      <div key={of} ref={slides}>
        {children}
      </div>
    </div>
  );
}
