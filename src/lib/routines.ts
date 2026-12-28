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

/** What a run says of itself: what came of it, when it was, and a word beside it when it did not go as it should. `failed`: said in red, once, by the word or by all there is to say. `told`: its machine keeps reports. */
export function runSaid({ status, startedAt, report, error }: RoutineRun, told: boolean, timeZone?: string, now = Date.now()) {
  const when = momentOf(startedAt, now, timeZone);
  if (status === "running") return { text: "Running", when, word: null, failed: false };
  if (status === "error") {
    const why = error ? plainText(error) : "";
    return why ? { text: why, when, word: "Failed", failed: true } : { text: "Failed", when, word: null, failed: true };
  }
  if (status === "skipped") return { text: "The run before it was still going", when, word: "Skipped", failed: false };
  const said = report ? plainText(report) : "";
  return { text: said || (told ? "Nothing new" : "Done"), when, word: null, failed: false };
}

/** The last one is still going. */
export const isRunning = (runs: readonly RoutineRun[]): boolean => runs[0]?.status === "running";

/** The last time it did run: one that was skipped says nothing of how it goes. */
export const lastRunOf = (routine: Row): RoutineRun | undefined => runsIn(routine.runsJson).find(({ status }) => status !== "skipped");

/** The ids in the order they run next, of which `held` keep the order they had: a list on screen does not move because one ran or was turned off. */
export function byNext(held: readonly string[], ids: readonly string[], nextOf: (id: string) => number): string[] {
  const here = new Set(ids);
  const order = held.filter((id) => here.has(id));
  const known = new Set(order);
  const fresh = ids.filter((id) => !known.has(id)).sort((a, b) => (nextOf(a) === nextOf(b) ? 0 : nextOf(a) - nextOf(b)));
  for (const id of fresh) {
    const at = order.findIndex((other) => nextOf(other) > nextOf(id));
    order.splice(at < 0 ? order.length : at, 0, id);
  }
  return order;
}

/** As many as a card has room for. */
const MARKS = 7;

/** The finished ones among the last, the oldest first, and what they add up to: "Last 7 runs: 6 done, 1 failed". */
export function marksOf(runs: readonly RoutineRun[]) {
  const shown = runs.filter(({ status }) => status !== "running").slice(0, MARKS).reverse();
  const counts = (["ok", "failed", "skipped"] as const).map((word) => {
    const count = shown.filter(({ status }) => status === (word === "failed" ? "error" : word)).length;
    return count ? `${count} ${word === "ok" ? "done" : word}` : null;
  });
  const label = `${shown.length === 1 ? "Last run" : `Last ${shown.length} runs`}: ${counts.filter(Boolean).join(", ")}`;
  return { shown, label };
}
