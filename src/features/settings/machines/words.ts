import type { MachineNow } from "../../../state/machineList";
import { useMachineWork } from "../../../state/machineWork";

/** How a machine is. The computer it is seen on is told from the rest. */
export const lineIn = ({ local, line }: Pick<MachineNow, "local" | "line">, here: boolean): string => (local && here ? `This computer, ${line.replace(/^V/, "v")}` : line);

/** What a machine's line says now, and what is being done to it. */
export function useLine({ id, line, local }: MachineNow, here: boolean): { line: string; bad: boolean; busy: boolean; waits: boolean } {
  const doing = useMachineWork((state) => state.doing[id]);
  const pending = useMachineWork((state) => state.pending[id]);
  const part = useMachineWork((state) => state.part[id]);
  const problem = useMachineWork((state) => state.problems[id]);
  const updating = doing === "update" || pending?.state === "updating";
  // One main waits on by itself is only offered: the person asked nothing.
  const waits = !updating && pending?.state === "waiting" && pending.queued === true;
  const said = updating ? (part !== undefined && part < 1 ? `Updating, ${Math.round(part * 100)}%` : "Updating") : doing === "restart" ? "Restarting" : (problem ?? (waits ? "Updates once its chats are done" : lineIn({ local, line }, here)));
  return { line: said, bad: problem !== undefined && !updating && !doing, busy: updating || doing !== undefined, waits };
}
