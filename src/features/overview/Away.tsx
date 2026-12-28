import { useEffect } from "react";
import { PictureLight } from "../../kit/PictureLight";
import { cameAt } from "../../lib/library";
import { needsEnd, useHowItEnded, watchEnd } from "../../state/chatEnds";
import { useSessions } from "../../state/sessions";
import { openSession } from "../../state/tabs";
import type { ChatMark } from "./Ask";
import { Rows } from "./Card";

type AwayProps = { workspaceId: string; now: number; Mark: ChatMark };

/** What ended and was not seen: what it said last, and then whose it is. */
export const Away = ({ ids, ...rest }: AwayProps & { ids: readonly string[] }) => (
  <Rows label="While you were away">
    {ids.map((id) => (
      <Ended key={id} id={id} {...rest} />
    ))}
  </Rows>
);

function Ended({ id, workspaceId, now, Mark }: AwayProps & { id: string }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const at = useSessions((state) => state.rows[id]?.lastMessage?.at ?? state.rows[id]?.updatedAt ?? 0);
  const failed = useSessions((state) => state.rows[id]?.status === "error");
  const asks = useSessions((state) => state.rows[id] !== undefined && needsEnd(state.rows[id]));
  useEffect(() => (asks ? watchEnd(id) : undefined), [asks, id]);
  const said = useHowItEnded(id);
  return (
    <div role="listitem" className="flex-none">
      <button type="button" data-stop onClick={() => openSession(workspaceId, id)} className="flex h-11 w-full items-center gap-2.5 rounded-r2 px-2 text-left transition-colors duration-120 hover:bg-hover">
        <span className="grid w-4 flex-none place-items-center">
          <PictureLight light={failed ? "stopped" : null}>
            <Mark id={id} size={20} />
          </PictureLight>
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span title={said} className="h-5 truncate leading-5 text-t1">
            {said}
          </span>
          <span className="flex min-w-0 gap-3 text-small text-t3">
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="flex-none tabular-nums">{cameAt(at, now)}</span>
          </span>
        </span>
      </button>
    </div>
  );
}
