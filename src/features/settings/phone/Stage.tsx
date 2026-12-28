import type { ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";

type StageProps = {
  at: number;
  name: string;
  state: "done" | "doing" | "now" | "todo";
  /** What came of it, once it is done. */
  fact?: ReactNode;
  last?: boolean;
  /** What there is to do in it, while it is the one that is open. */
  children?: ReactNode;
};

/** One of the steps, down a line: its number, which is a tick once it is done, and what there is to do in the one that is open. */
export function Stage({ at, name, state, fact, last = false, children }: StageProps) {
  const open = (state === "now" || state === "doing") && Boolean(children);
  return (
    <li aria-label={name} aria-current={state === "now" || state === "doing" ? "step" : undefined} className="relative flex min-w-0 gap-3.5 pb-6 last:pb-0">
      {!last && <span aria-hidden className="absolute top-8 bottom-1 left-3.5 w-px bg-line" />}
      <span className={`grid size-7 flex-none place-items-center rounded-full text-label font-medium tabular-nums transition-colors duration-200 ${state === "done" ? "bg-ink text-onink" : state === "todo" ? "bg-box text-t3" : "bg-card text-t1 shadow-lift"}`}>
        {state === "done" ? <Icon name="check" size={14} /> : state === "doing" ? <Spinner /> : at}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2">
          <h2 className={`leading-5 font-medium transition-colors duration-200 ${state === "todo" ? "text-t3" : "text-t1"}`}>{name}</h2>
          {state === "done" && fact && <span className="min-w-0 truncate text-label text-t3">{fact}</span>}
        </span>
        {open && <div className="flex flex-col items-start gap-3 pt-1 transition-opacity duration-200 ease-out starting:opacity-0">{children}</div>}
      </div>
    </li>
  );
}
