import { Icon } from "../../../kit/Icon";
import { WherePicker } from "../../../kit/WherePicker";
import { envOfSession } from "../../../lib/client/registry";
import { machineIcon, machineName, useMachinesOf } from "../../../state/machines";
import { placeNew } from "../../../state/newSessions";
import { useSessions } from "../../../state/sessions";

/** The machine a chat works on, where its workspace has more than one. While it is `fresh` it can be another. */
export function MachineChip({ sessionId, fresh }: { sessionId: string; fresh: boolean }) {
  const env = envOfSession(sessionId);
  const machines = useMachinesOf(useSessions((state) => state.rows[sessionId]?.workspaceId ?? ""));
  const name = machineName(env);
  if (!machines.some(({ id }) => id !== env)) return null;
  if (fresh)
    return (
      <WherePicker
        label="Machine"
        now={env}
        all={machines.map(({ id, name, off }) => ({ id, icon: machineIcon(id), name, off }))}
        onPick={(envId) => void placeNew(sessionId, { envId, worktree: null })}
      />
    );
  return (
    <span title={`It works on ${name}`} className="flex h-7 min-w-0 items-center gap-[7px] px-2 text-t2">
      <Icon name={machineIcon(env)} size={15} />
      <span className="truncate">{name}</span>
    </span>
  );
}
