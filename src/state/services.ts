import { create } from "zustand";
import { client } from "../lib/client";
import type { CentralJoinPair, Process, ProcessRemoved, ProcessRun, ProcessSpec, WorkspaceChanged } from "../lib/protocol";
import { envAgain, isOn, isRetry, runAt, standingOf, type Command, type Place, type Service } from "../lib/services";
import { attemptsIn, savingOf } from "./attempts";
import { machineLists } from "./machineLists";

const lists = machineLists<Service>(
  async (workspaceId, envId) => (await client.request<Process[]>("process_list", { workspaceId }, envId)).map((process) => ({ ...process, envId })),
  { told: true },
);

export const useServices = lists.use;

type Asked = {
  /** What was asked of a run and is not done yet. */
  commands: Record<string, Command>;
  /** Runs that fell and were started again on their own, as they were when they fell, until the new try stands. */
  fallen: Record<string, ProcessRun>;
  /** What went wrong with what was last tried: on a run, on the service (its id alone), or as it was saved (`savingOf`). */
  problems: Record<string, string>;
};

export const useServicesAsked = create<Asked>()(() => ({ commands: {}, fallen: {}, problems: {} }));
const { attempt, forget } = attemptsIn(useServicesAsked);

export const runKey = (id: string, place: Place): string => `${id}\0${place ?? ""}`;
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  client.on("process-changed", (payload, envId) => {
    noteFalls(payload as Process);
    lists.hear((payload as Process).workspaceId, { ...(payload as Process), envId });
  });
  client.on("process-removed", (payload) => lists.drop((payload as ProcessRemoved).id));
  // What a workspace's own change does to its services is not said of each: the folder they run in, and those of another that joins it.
  client.on("workspace-changed", (payload, envId) => lists.reload(envId, (payload as WorkspaceChanged).workspaceId));
  client.on("workspaces-joined", (payload) => lists.reload(undefined, (payload as CentralJoinPair).into));
}

/** Up this long after it fell, a run is said to run. One that falls at once, again and again, is not up and down on screen at each try. */
const STANDS_MS = 1500;

function noteFalls({ id, runs }: Process) {
  for (const run of runs) {
    const was = rowOf(id) && runAt(rowOf(id)!, run.worktree);
    if (run.state !== "running" || !was || !isRetry(was) || was.restarts !== run.restarts) continue;
    const key = runKey(id, run.worktree);
    useServicesAsked.setState(({ fallen }) => ({ fallen: { ...fallen, [key]: was } }));
    setTimeout(() => {
      if (useServicesAsked.getState().fallen[key] === was) useServicesAsked.setState(({ fallen: { [key]: _, ...fallen } }) => ({ fallen }));
    }, STANDS_MS);
  }
}

/** A run as it is shown: one that only now got up again is still the one that fell. */
export const shownRun = (run: ProcessRun | undefined, fallen: ProcessRun | undefined): ProcessRun | undefined =>
  run?.state === "running" && fallen?.restarts === run.restarts ? fallen : run;

/** Keeps a workspace's services current while they are on screen. The answer ends it. */
export function watchServices(workspaceId: string): () => void {
  listen();
  return lists.watch(workspaceId);
}

/** Reads those of a workspace that is not on screen. */
export function lookAtServices(workspaceId: string) {
  listen();
  lists.look(workspaceId);
}

export const reloadServices = () => lists.reload();

/** A restart is shown at least this long: a fast one would not be seen. */
const RESTART_SHOWN_MS = 800;

const rowOf = (id: string) => useServices.getState().rows[id];

/** What was last sent of each run, until its machine answers. */
const sent = new Map<string, Promise<unknown>>();

/** Starts, stops or restarts a service in one place. */
export async function commandRun(id: string, place: Place, command: Command) {
  const service = rowOf(id);
  const key = runKey(id, place);
  const { commands } = useServicesAsked.getState();
  // Stopping calls off a start; anything else asked twice is one press.
  if (!service || (commands[key] && command !== "stop") || commands[key] === "stop") return;
  useServicesAsked.setState((state) => ({ commands: { ...state.commands, [key]: command } }));
  const env = command === "start" ? envAgain(service, runAt(service, place)) : undefined;
  await attempt(key, async () => {
    // A stop that came in the middle of a start would leave it up: it goes after.
    await sent.get(key);
    const asked = client.request<Process>(`process_${command}`, { workspaceId: service.workspaceId, id, ...(place && { worktree: place }), ...(env && { env }) }, service.envId);
    sent.set(key, asked.catch(() => {}));
    const [now] = await Promise.all([asked, command === "restart" ? new Promise((shown) => setTimeout(shown, RESTART_SHOWN_MS)) : null]);
    // A restart is heard of as it goes: its answer may be older than that.
    if (command !== "restart") lists.hear(service.workspaceId, { ...now, envId: service.envId });
  });
  // A stop pressed meanwhile has taken its place.
  if (useServicesAsked.getState().commands[key] === command) useServicesAsked.setState(({ commands: { [key]: _, ...commands } }) => ({ commands }));
}

/** Stops it, or starts it over, everywhere it is on. */
export function commandEverywhere(id: string, command: "stop" | "restart") {
  for (const run of rowOf(id)?.runs ?? []) if (isOn(standingOf(run))) void commandRun(id, run.worktree, command);
}

export const deleteService = (id: string) =>
  attempt(id, async () => {
    const { workspaceId, envId } = rowOf(id)!;
    await client.request("process_delete", { workspaceId, id }, envId);
    lists.drop(id);
  });

/** Makes one. Its id, or null when it could not be: why is said under `draft`. */
export async function createService(workspaceId: string, envId: string, draft: string, spec: ProcessSpec): Promise<string | null> {
  let made: string | null = null;
  await attempt(draft, async () => {
    const process = await client.request<Process>("process_create", { workspaceId, ...spec }, envId);
    lists.hear(workspaceId, { ...process, envId });
    made = process.id;
  });
  return made;
}

export const saveService = (id: string, changes: Partial<ProcessSpec>) =>
  attempt(savingOf(id), async () => {
    const { workspaceId, envId } = rowOf(id)!;
    lists.hear(workspaceId, { ...(await client.request<Process>("process_update", { workspaceId, id, ...changes }, envId)), envId });
  });

/** What is typed and let go of, a draft or a change, takes with it what was said as it was saved. */
export const leaveServiceEdit = forget;
