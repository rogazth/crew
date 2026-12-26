import { useEffect, useState } from "react";
import type { Routine } from "../../lib/routines";
import { planOf } from "../../lib/schedule";
import { momentOf, zoneSaid } from "../../lib/time";

/** When it runs next, or why it does not. Read again each minute: "tomorrow" becomes "today". */
export function NextRun({ routine: { enabled, nextRunAt, schedule, lastRunAt }, running, timeZone }: { routine: Routine; running: boolean; timeZone: string | undefined }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (running) return "Running now";
  if (enabled && nextRunAt) return ["Next run", momentOf(nextRunAt, now, timeZone).replace(/^To/, "to"), zoneSaid(timeZone, now)].filter(Boolean).join(" ");
  const done = lastRunAt && planOf(schedule).repeat === "once";
  return done ? "It ran, and does not run again" : enabled ? "It does not run again" : "Paused";
}
