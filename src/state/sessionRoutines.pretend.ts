import { create as store } from "zustand";
import { useShallow } from "zustand/shallow";
import { isRunning, type RoutineRun } from "../lib/routines";
import { nextOf, planOf, storedPlan } from "../lib/schedule";
import { attemptsIn } from "./attempts";
import { persist } from "./persist";
import { useRoutinesAsked } from "./routines";
import type { SessionRoutine, SessionRoutineSaid } from "./sessionRoutines";
import { useSessions } from "./sessions";

/**
 * Acted out: the routines that no bot runs. crewd has none. They are kept by this window alone, under one key of localStorage, no session is made nor
 * told anything for them, and what their runs say is made up. Only `sessionRoutines.ts` asks for it.
 */
const KEPT = "crew:session-routines";

type Rows = Record<string, SessionRoutine>;
type Held = { rows: Rows };

const useSessionRoutines = store<Held>()(persist((): Held => ({ rows: {} }), { name: KEPT }));
const rows = () => useSessionRoutines.getState().rows;
/** What goes wrong with one is said where that of a bot's is. */
const { attempt, forget } = attemptsIn(useRoutinesAsked);

export const useIds = (workspaceId: string): string[] => useSessionRoutines(useShallow((state) => Object.values(state.rows).flatMap((one) => (one.workspaceId === workspaceId ? one.id : []))));
export const useHas = (workspaceId: string, id: string | null): boolean => useSessionRoutines((state) => id !== null && state.rows[id]?.workspaceId === workspaceId);
export const useOne = (id: string): SessionRoutine | undefined => useSessionRoutines((state) => state.rows[id]);
export const oneOf = (id: string): SessionRoutine | undefined => rows()[id];
export const useOfSession = (sessionId: string): SessionRoutine[] =>
  useSessionRoutines(useShallow((state) => Object.values(state.rows).filter(({ chat }) => chat.kind === "session" && chat.sessionId === sessionId)));

/** Its session was deleted: it has nowhere to run. Not before every machine said what it has. */
const goneIn = ({ rows, whole }: ReturnType<typeof useSessions.getState>, { workspaceId, chat }: SessionRoutine) => chat.kind === "session" && !rows[chat.sessionId] && (whole[workspaceId] ?? false);
export function useIsGone(id: string): boolean {
  const one = useOne(id);
  return useSessions((state) => one !== undefined && goneIn(state, one));
}

const put = (one: SessionRoutine) => useSessionRoutines.setState((state) => ({ rows: { ...state.rows, [one.id]: one } }));
function change(id: string, to: (one: SessionRoutine) => Partial<SessionRoutine>) {
  const one = oneOf(id);
  if (one) put({ ...one, ...to(one) });
}

/** With when it runs next, as crewd counts it. */
function timed(one: SessionRoutine, now: Partial<SessionRoutine>): Partial<SessionRoutine> {
  const { enabled, schedule } = { ...one, ...now };
  return { ...now, nextRunAt: enabled ? nextOf(planOf(schedule)) : null };
}

export function create(workspaceId: string, { name, prompt, plan, chat }: SessionRoutineSaid): string {
  const id = crypto.randomUUID();
  put({ id, workspaceId, name: name.trim(), prompt: prompt.trim(), schedule: storedPlan(plan), enabled: true, nextRunAt: nextOf(plan), chat, runs: [] });
  return id;
}

export function save(id: string, { name, prompt, plan, chat }: SessionRoutineSaid) {
  forget(id);
  change(id, (one) => {
    const schedule = storedPlan(plan);
    const said = { name: name.trim(), prompt: prompt.trim(), chat, schedule };
    return schedule === one.schedule ? said : timed(one, said);
  });
}

export const turn = (id: string, enabled: boolean) =>
  attempt(id, async () => {
    const one = oneOf(id);
    if (enabled && one && nextOf(planOf(one.schedule)) === null) throw new Error("Its time has passed. Pick another first.");
    change(id, (one) => timed(one, { enabled }));
  });

export async function remove(id: string) {
  useSessionRoutines.setState((state) => ({ rows: Object.fromEntries(Object.entries(state.rows).filter(([other]) => other !== id)) }));
  forget(id);
}

const RUN_MS = 2600;
/** As many as crewd keeps. */
const KEEP = 10;
/** One after the other, so that every way a run ends is seen. */
const ENDS: readonly Partial<RoutineRun>[] = [
  { status: "ok", report: "Done. There is nothing left for you to do." },
  { status: "ok", report: null },
  { status: "error", error: "The connection was lost before it finished" },
];

export function run(id: string, trigger: RoutineRun["trigger"] = "manual") {
  const one = oneOf(id);
  if (!one || goneIn(useSessions.getState(), one)) return;
  const startedAt = Date.now();
  const next: RoutineRun = { id: crypto.randomUUID(), startedAt, finishedAt: null, status: "running", trigger };
  if (isRunning(one.runs)) {
    // It came due while its own last run was still going: that one goes on, and is still the first.
    const [now, ...rest] = one.runs;
    return change(id, () => ({ runs: [now!, { ...next, status: "skipped" as const, finishedAt: startedAt }, ...rest].slice(0, KEEP) }));
  }
  change(id, ({ runs }) => ({ runs: [next, ...runs].slice(0, KEEP), lastRunAt: startedAt }));
  setTimeout(() => end(id, next.id), RUN_MS);
}

const end = (id: string, runId: string) =>
  change(id, ({ runs }) => {
    const last = runs.find(({ status }) => status === "ok" || status === "error");
    const at = last ? ENDS.findIndex(({ status, report }) => status === last.status && Boolean(report) === Boolean(last.report)) + 1 : 0;
    return { runs: runs.map((run) => (run.id === runId ? { ...run, ...ENDS[at % ENDS.length], finishedAt: Date.now() } : run)) };
  });

/** A timer counts no further than this. */
const FAR_MS = 2 ** 31 - 1;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Runs what is due, and waits for the next. */
function wait() {
  clearTimeout(timer);
  const at = Math.min(...Object.values(rows()).flatMap(({ nextRunAt }) => nextRunAt ?? []));
  if (at === Infinity) return;
  timer = setTimeout(
    () => {
      const due = Object.values(rows()).filter(({ nextRunAt }) => nextRunAt !== null && nextRunAt <= Date.now());
      for (const { id } of due) {
        run(id, "schedule");
        change(id, (one) => timed(one, {}));
      }
      if (due.length === 0) wait();
    },
    Math.min(FAR_MS, Math.max(0, at - Date.now())),
  );
}

/** What was running as the window went is over, and what came due while it was closed was not run. */
export function start() {
  for (const one of Object.values(rows())) {
    if (isRunning(one.runs)) end(one.id, one.runs[0]!.id);
    if (one.nextRunAt !== null && one.nextRunAt <= Date.now()) change(one.id, (held) => timed(held, {}));
  }
  wait();
  useSessionRoutines.subscribe(wait);
}
