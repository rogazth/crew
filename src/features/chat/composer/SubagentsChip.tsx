import { Popover } from "@base-ui/react/popover";
import { useShallow } from "zustand/shallow";
import { Mark } from "../../../kit/Mark";
import { ITEM } from "../../../kit/popup";
import { Signal } from "../../../kit/Signal";
import { lightOf } from "../../../state/arrange";
import { useSessions } from "../../../state/sessions";
import { openSession } from "../../../state/tabs";
import { TrayMenu } from "./TrayMenu";

const LOUDEST = ["asks", "stopped", "working"] as const;

/** The light of a subagent that is at work, wants the person, or stopped. One that is done has none, and is not here. */
function useLight(id: string) {
  return useSessions((state) => {
    const row = state.rows[id];
    const light = row ? lightOf(row) : null;
    return light === "unread" ? null : light;
  });
}

/** Whoever works for this chat now. Each opens as a chat of its own. */
export function SubagentsChip({ sessionId }: { sessionId: string }) {
  const ids = useSessions(
    useShallow((state) =>
      Object.values(state.rows)
        .filter((row) => row.parentId === sessionId && row.kind === "child" && LOUDEST.some((light) => light === lightOf(row)))
        .map((row) => row.id),
    ),
  );
  const light = useSessions((state) => LOUDEST.find((one) => ids.some((id) => state.rows[id] && lightOf(state.rows[id]) === one)));
  const name = useSessions((state) => (ids.length === 1 ? state.rows[ids[0]!]?.name : null));
  if (!light) return null;
  return (
    <TrayMenu
      label="Subagents"
      picture={<Signal light={light} />}
      said={<span className="truncate @max-[420px]/chat:hidden">{name ?? "Subagents"}</span>}
    >
      <div className="flex max-h-56 flex-col overflow-y-auto [scrollbar-width:none]">
        {ids.map((id) => (
          <SubagentLine key={id} id={id} />
        ))}
      </div>
    </TrayMenu>
  );
}

function SubagentLine({ id }: { id: string }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const provider = useSessions((state) => state.rows[id]?.provider ?? "");
  const workspaceId = useSessions((state) => state.rows[id]?.workspaceId ?? "");
  const light = useLight(id);
  return (
    <Popover.Close title={name} className={`${ITEM} transition-colors duration-120 hover:bg-hover`} onClick={() => openSession(workspaceId, id)}>
      <span className="grid w-5 flex-none place-items-center">
        <Mark provider={provider} vivid />
      </span>
      <span className="min-w-0 flex-1 truncate text-left">{name}</span>
      {light && <Signal light={light} />}
    </Popover.Close>
  );
}
