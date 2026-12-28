import type { Routine } from "../../lib/protocol";
import { planOf } from "../../lib/schedule";
import { momentOf, zoneSaid } from "../../lib/time";
import { useMinute } from "./useMinute";

type Timed = Pick<Routine, "enabled" | "schedule"> & { nextRunAt?: number | null; lastRunAt?: number | null };

/** When it runs next, or why it does not. */
export function NextRun({ routine: { enabled, nextRunAt, schedule, lastRunAt }, running, timeZone }: { routine: Timed; running: boolean; timeZone: string | undefined }) {
  const now = useMinute();
  if (running) return "Running now";
  if (enabled && nextRunAt) return ["Next run", momentOf(nextRunAt, now, timeZone).replace(/^To/, "to"), zoneSaid(timeZone, now)].filter(Boolean).join(" ");
  const done = lastRunAt && planOf(schedule).repeat === "once";
  return done ? "It ran, and does not run again" : enabled ? "It does not run again" : "Paused";
}
