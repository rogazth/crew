import { useRef, type ReactNode } from "react";
import { DRAWER, slides } from "./slides";
import { Turns } from "./Turns";

/** Where the steps are: one goes to a side as the next one comes from the other. In a drawer of a phone nothing goes to a side: the whole card gives its place to another. */
export function StepStage({ of, back, children }: { /** Which step it is. */ of: string; /** It is come back to. */ back: boolean; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  return (
    <div ref={stage} data-back={back || undefined} className="relative overflow-x-clip">
      <Turns of={of} back={back} card={() => stage.current!.closest(DRAWER)} />
      <div key={of} ref={slides}>
        {children}
      </div>
    </div>
  );
}
