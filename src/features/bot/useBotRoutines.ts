import { envOfSession } from "../../lib/client/registry";
import type { MachineList } from "../../state/machineLists";
import { useRoutines } from "../../state/routines";

/** The routines of a bot, as its machine lists them. */
export function useBotRoutines(workspaceId: string, sessionId: string): MachineList | undefined {
  const rows = useRoutines((state) => state.rows);
  const env = envOfSession(sessionId);
  const list = useRoutines((state) => state.lists[workspaceId]?.find(({ envId }) => envId === env));
  return list && { ...list, ids: list.ids.filter((id) => rows[id]?.sessionId === sessionId) };
}
