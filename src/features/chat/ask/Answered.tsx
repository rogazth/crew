import type { ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import { timeOfDay } from "../../../lib/time";
import { useUnfolding } from "../unfolding";
import type { End } from "./end";

/** What was asked and what the person said, in the card's place. It opens onto what came of it, if there is more to see. */
export function Answered({ sessionId, line: id, end: { what, said, ok, at }, children }: { sessionId: string; line: string; end: End; children?: ReactNode }) {
  const [open, turn] = useUnfolding(sessionId, `ask ${id}`);
  const line = (
    <>
      <span className="grid size-6 flex-none place-items-center rounded-full bg-box text-t2">
        <Icon name={ok ? "check" : "x"} size={13} />
      </span>
      <span title={what} className="min-w-0 flex-1 truncate text-t1">
        {what}
      </span>
      <span title={said} className="max-w-[55%] min-w-0 flex-none truncate text-label text-t3">
        {said}
        {at !== undefined && <time dateTime={new Date(at).toISOString()} className="pl-1.5">{timeOfDay(at)}</time>}
      </span>
      {children && <Icon name="chevron-right" size={13} className="chat-chevron" />}
    </>
  );
  if (!children) return <div className="ask-end">{line}</div>;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={turn} className="ask-end w-full text-left">
        {line}
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}
