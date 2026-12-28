import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Glide } from "../../../kit/Glide";
import { Lead } from "../../../kit/Menu";
import { Mark } from "../../../kit/Mark";
import { ITEM } from "../../../kit/popup";
import { useSessions } from "../../../state/sessions";
import { openMate, useMate } from "../mate";
import { Since } from "../Working";
import { doingOf } from "./team";

/** Who they are and what each is on, in the sheet of the composer's other menus. Each opens as the chat it is. */
export function SubagentsSheet({ ids }: { ids: readonly string[] }) {
  // Nobody changes place under the pointer: who comes goes last.
  const [order, setOrder] = useState(ids);
  const now = [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))];
  if (now.join() !== order.join()) setOrder(now);
  return (
    <div data-fade className="sheet-rows">
      <Glide rows />
      {now.map((id) => (
        <Mate key={id} id={id} />
      ))}
    </div>
  );
}

function Mate({ id }: { id: string }) {
  const { name, provider, at, on } = useMate(id);
  return (
    <Popover.Close data-row data-mate={id} title={name} className={`${ITEM} w-full`} onClick={() => openMate(id)}>
      <Lead>
        <Mark provider={provider} />
      </Lead>
      <span className="max-w-3/5 min-w-0 truncate">{name}</span>
      {at === "working" ? <Doing id={id} /> : <span className={`min-w-0 flex-1 truncate text-label ${at === "stopped" ? "text-bad" : "text-t3"}`}>{on}</span>}
      {at === "asks" && <span className="flex-none pl-3 text-label font-medium text-info">Answer</span>}
    </Popover.Close>
  );
}

/** The step it is at and how long its turn has taken. Alone, so another step draws nothing else; the time has its room from the start. */
function Doing({ id }: { id: string }) {
  const doing = useSessions((state) => doingOf(state.rows[id]?.turn));
  const since = useSessions((state) => state.rows[id]?.turn?.startedAt);
  return (
    <>
      <span data-doing className="min-w-0 flex-1 truncate text-label text-t3">
        {doing}
      </span>
      <span data-since className="w-20 flex-none text-right text-label whitespace-nowrap">
        {since !== undefined && <Since at={since} />}
      </span>
    </>
  );
}
