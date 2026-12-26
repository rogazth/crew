import type { Routine as Row } from "./protocol";
import { plainText } from "./plainText";
import { momentOf } from "./time";

/** `skipped`: it came due while its own last run was still going. */
export type RoutineRun = {
  id: string;
  startedAt: number;
  finishedAt: number | null;
  status: "running" | "ok" | "error" | "skipped";
  trigger: "schedule" | "manual";
  /** Why it failed. */
  error?: string | null;
  /** What it delivered. A machine whose Crew is older does not keep it with the run. */
  report?: string | null;
};

/** A routine and the machine it is on, with the zone of that machine's clock when it says it. */
export type Routine = Row & { envId: string; timeZone?: string };

/** The runs a routine carries with it, the last one first. Anything that is not one is passed over. */
export function runsIn(json: string): RoutineRun[] {
  try {
    const runs: unknown = JSON.parse(json);
    return Array.isArray(runs) ? runs.filter((run): run is RoutineRun => typeof (run as RoutineRun | null)?.id === "string") : [];
  } catch {
    return [];
  }
}

/** What a run says of itself: what came of it, when it was, and a word when it did not go as it should. `told`: its machine keeps reports. */
export function runSaid({ status, startedAt, report, error }: RoutineRun, told: boolean, timeZone?: string, now = Date.now()) {
  const when = momentOf(startedAt, now, timeZone);
  if (status === "running") return { text: "Running", when, word: null };
  if (status === "error") return { text: (error && plainText(error)) || "It did not finish", when, word: "Failed" as const };
  if (status === "skipped") return { text: "The run before it was still going", when, word: "Skipped" as const };
  const said = report ? plainText(report) : "";
  return { text: said || (told ? "Nothing new" : "Done"), when, word: null };
}
