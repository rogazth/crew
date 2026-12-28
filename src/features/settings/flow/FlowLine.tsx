import type { ReactNode } from "react";
import { Spinner } from "../../../kit/Signal";

/** How a sign in goes, in words, with what can be done about it at its end. */
export function FlowLine({ says, failed = false, children }: { says: string; failed?: boolean; children?: ReactNode }) {
  return (
    <div role={failed ? "alert" : "status"} className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
      {!failed && <Spinner />}
      <span className={`min-w-0 flex-1 wrap-anywhere select-text ${failed ? "text-bad" : "text-t2"}`}>{says}</span>
      {children}
    </div>
  );
}
