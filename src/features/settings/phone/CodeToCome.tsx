import type { ReactNode } from "react";
import { WaitLine } from "../../../kit/WaitLine";

/** The code's place while it is on its way, with what is awaited in it, and under it, in as much room as its address and its account take, what there is
 *  to do for it. */
export const CodeToCome = ({ waits, children }: { waits: string; children?: ReactNode }) => (
  <>
    <span className="grid size-52 flex-none place-items-center rounded-r2 bg-box">
      <WaitLine text={waits} />
    </span>
    <div className="mt-3 flex min-h-20 w-full max-w-84 flex-col items-center gap-2 leading-5 text-pretty text-t2">{children}</div>
  </>
);
