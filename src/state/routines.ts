import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession, LOCAL, onConnected } from "../lib/client/registry";
import type { Routine as Row, ScheduledRoutine } from "../lib/protocol";
import { runsIn, type Routine, type RoutineRun } from "../lib/routines";
import { nextOf, planOf, storedPlan, type Plan } from "../lib/schedule";
import { attemptsIn, savingOf } from "./attempts";
import { machineLists } from "./machineLists";

/** What is typed of a routine. */
export type RoutineForm = { name: string; prompt: string; bot: string; plan: Plan };

const asked = new Map<string, Promise<ScheduledRoutine[]>>();
/** A machine lists the routines of all its workspaces together: for several at once it is asked once. */
function listOf(envId: string): Promise<ScheduledRoutine[]> {
  const all = asked.get(envId) ?? client.request<ScheduledRoutine[]>("routine_list", {}, envId);
  asked.set(envId, all);
  queueMicrotask(() => asked.delete(envId));
  return all;
}

// crewd does not say when another window or a bot writes one, only when one runs.
const lists = machineLists<Routine>(async (workspaceId, envId) => {
  const all = await listOf(envId);
  return all.filter(({ session }) => session.workspaceId === workspaceId).map(({ routine, timeZone }) => ({ ...routine, envId, ...(timeZone && { timeZone }) }));
});

export const useRoutines = lists.use;

/** The zone of a machine's clock, as its routines say it; unknown while it has none. */
export const useZoneOf = (envId: string): string | undefined => useRoutines((state) => Object.values(state.rows).find((row) => row.envId === envId)?.timeZone);

type Asked = {
  /** What went wrong with what was last tried on each one, by its id, or as it was saved (`savingOf`). */
  problems: Record<string, string>;
  /** The last runs with what they delivered, by routine. `told`: its machine keeps that. */
  runs: Record<string, { list: RoutineRun[]; told: boolean }>;
};

export const useRoutinesAsked = create<Asked>()(() => ({ problems: {}, runs: {} }));
/** What goes wrong with a routine is said by it. */
const { attempt, forget } = attemptsIn(useRoutinesAsked);

/** The routines whose runs are on screen. */
const looked = new Map<string, number>();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  const readLooked = (envId: string) => {
    for (const id of looked.keys()) if (rowOf(id)?.envId === envId) void readRuns(id);
  };
  client.on("routines-changed", (_payload, envId) => {
    lists.reload(envId);
    readLooked(envId);
  });
  // A machine that was off could not say them.
  onConnected(readLooked);
}

/** Keeps a workspace's routines current while they are on screen. The answer ends it. */
export function watchRoutines(workspaceId: string): () => void {
  listen();
  return lists.watch(workspaceId);
}

/** Reads those of a workspace that is not on screen. */
export function lookAtRoutines(workspaceId: string) {
  listen();
  lists.look(workspaceId);
}

export const reloadRoutines = () => lists.reload();

const rowOf = (id: string) => useRoutines.getState().rows[id];

type Kept = Pick<Row, "sessionId" | "name" | "enabled" | "prompt" | "schedule">;

/** When it runs next, for a crewd that does not work it out itself. What does not touch its schedule leaves it: a count goes on from where it was. */
function nextRunOf({ enabled, schedule }: Kept, was: Row | null): Pick<Row, "nextRunAt"> {
  const held = was?.enabled && was.schedule === schedule ? was.nextRunAt : undefined;
  const at = !enabled ? null : held && held > Date.now() ? held : nextOf(planOf(schedule));
  return at === null ? {} : { nextRunAt: at };
}

/** Keeps a routine over what it `was`, and answers it as its machine has it now. */
async function upsert(envId: string, now: Kept, was: Routine | null): Promise<Routine> {
  const { sessionId, name, enabled, prompt, schedule } = now;
  const { nextRunAt = null } = nextRunOf(now, was);
  const row = await client.request<Row>("routine_upsert", { id: was?.id ?? null, sessionId, name, enabled, prompt, schedule, nextRunAt, createdBy: null }, envId);
  return { ...row, envId, ...(was?.timeZone && { timeZone: was.timeZone }) };
}

/** On or off, at once: it goes back if its machine refuses. */
export async function turnRoutine(workspaceId: string, id: string, enabled: boolean) {
  const row = rowOf(id);
  if (!row) return;
  const turned: Routine = { ...row, enabled };
  delete turned.nextRunAt;
  Object.assign(turned, nextRunOf(turned, row));
  lists.hear(workspaceId, turned);
  const done = await attempt(id, async () => {
    if (enabled && turned.nextRunAt === undefined) throw new Error("Its time has passed. Pick another first.");
    lists.hear(workspaceId, await upsert(row.envId, turned, row));
  });
  if (!done) lists.hear(workspaceId, row);
}

export const runRoutine = (id: string) =>
  attempt(id, async () => {
    const { envId } = rowOf(id)!;
    await client.request("routine_run_now", { routineId: id }, envId);
    lists.reload(envId);
    void readRuns(id);
  });

export const deleteRoutine = (id: string) =>
  attempt(id, async () => {
    await client.request("routine_delete", { id }, rowOf(id)!.envId);
    lists.drop(id);
  });

/** Makes one, on its bot's machine. Its id, or null when it could not be: why is said under `draft`. */
export async function createRoutine(workspaceId: string, draft: string, { name, prompt, bot, plan }: RoutineForm): Promise<string | null> {
  let made: string | null = null;
  await attempt(draft, async () => {
    const envId = envOfSession(bot) ?? LOCAL;
    const row = await upsert(envId, { sessionId: bot, name: name.trim(), enabled: true, prompt: prompt.trim(), schedule: storedPlan(plan) }, null);
    lists.hear(workspaceId, row);
    // The zone of its machine's clock comes with the list.
    lists.reload(envId);
    made = row.id;
  });
  return made;
}

/** Saves what was changed over what it is now: what its bot changed meanwhile, and a schedule nobody touched, stay as they are. */
export const saveRoutine = (workspaceId: string, id: string, was: RoutineForm, now: RoutineForm) =>
  attempt(savingOf(id), async () => {
    const row = rowOf(id)!;
    const planned = JSON.stringify(was.plan) !== JSON.stringify(now.plan);
    const changed = {
      ...row,
      ...(was.name !== now.name && { name: now.name.trim() }),
      ...(was.prompt !== now.prompt && { prompt: now.prompt.trim() }),
      ...(was.bot !== now.bot && { sessionId: now.bot }),
      ...(planned && { schedule: storedPlan(now.plan) }),
    };
    const saved = await upsert(row.envId, changed, row);
    lists.hear(workspaceId, saved);
    // What was wrong with it before may be what was just changed.
    forget(id);
    if (was.bot !== now.bot && saved.sessionId !== now.bot) throw new Error("This machine’s Crew cannot move a routine to another bot. Update it first.");
  });

async function readRuns(id: string) {
  const row = rowOf(id);
  if (!row) return;
  const put = (list: RoutineRun[], told: boolean) => useRoutinesAsked.setState(({ runs }) => ({ runs: { ...runs, [id]: { list, told } } }));
  try {
    put(await client.request<RoutineRun[]>("routine_runs", { routineId: id }, row.envId), true);
  } catch {
    // An older Crew, or one that is off: the runs the routine carries with it.
    if (!useRoutinesAsked.getState().runs[id]?.told) put(runsIn(row.runsJson), false);
  }
}

/** Keeps a routine's runs current while they are on screen. The answer ends it. */
export function watchRuns(id: string): () => void {
  looked.set(id, (looked.get(id) ?? 0) + 1);
  void readRuns(id);
  return () => {
    const left = looked.get(id)! - 1;
    if (left > 0) looked.set(id, left);
    else looked.delete(id);
  };
}

/** What is typed and let go of, a draft or a change, takes with it what was said as it was saved. */
export const leaveRoutineEdit = forget;
