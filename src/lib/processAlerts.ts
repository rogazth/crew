import * as api from "./api";
import { client } from "./client";
import { envsOf } from "./client/registry";
import { dispatchNotification } from "./notifications";
import type { Process, ProcessRun, ProcessState } from "./protocol";
import { closeToast } from "./toasts";

/**
 * A command that fails on its own is news: one that exits with an error, or
 * one auto-restart gave up on. A stop by hand ends `stopped`, a clean exit
 * `exited` with code 0; neither is.
 */
export function crashNews(prev: ProcessState | undefined, run: Pick<ProcessRun, "state" | "exitCode">): string | null {
  if (prev === undefined || prev === run.state) return null;
  if (run.state === "crashed") return "Kept crashing, and was left stopped";
  if (run.state !== "exited" || run.exitCode === 0) return null;
  return run.exitCode === null ? "Was killed by a signal" : `Exited with code ${run.exitCode}`;
}

/** The state each run was last seen in, by process and worktree. */
const states = new Map<string, ProcessState>();
const seeded = new Set<string>();
let booted = false;

const runKey = (process: Process, run: ProcessRun) => `${process.id}\0${run.worktree ?? ""}`;
/** What a run's crash toast is filed under, so seeing the run or a restart takes it down. */
const toastKey = (processId: string, worktree: string | null) => `process:${processId}\0${worktree ?? ""}`;

/** The run on screen: its output, in its own tab or on the Services page. */
export type SeenProcess = { processId: string; worktree: string | null };
let visible: SeenProcess | null = null;

const shows = (seen: SeenProcess | null, processId: string, worktree: string | null) =>
  seen !== null && seen.processId === processId && seen.worktree === worktree;

/**
 * What the user is looking at: its crash toasts come down, and while the
 * window is in front a crash of it needs none, the output says it already.
 */
export function setVisibleProcess(next: SeenProcess | null): void {
  visible = next;
  if (next) closeToast(toastKey(next.processId, next.worktree));
}

function hear(process: Process) {
  for (const run of process.runs) {
    const key = runKey(process, run);
    const news = crashNews(states.get(key), run);
    states.set(key, run.state);
    // Up again: the crash is old news.
    if (run.state === "starting" || run.state === "running") closeToast(toastKey(process.id, run.worktree));
    if (!news) continue;
    if (shows(visible, process.id, run.worktree) && document.hasFocus()) continue;
    void dispatchNotification({
      source: "process",
      title: process.name,
      body: run.worktree ? `${news} in ${run.worktree.split("/").pop()}` : news,
      key: `process:${key}`,
      group: toastKey(process.id, run.worktree),
    });
  }
}

/**
 * Watches every workspace's commands. Each one's runs are read once first, so
 * a server that was up before the window opened is known to be up when it
 * falls over.
 */
export function watchProcesses(workspaceIds: readonly string[]): void {
  if (!booted) {
    booted = true;
    client.on("process-changed", (payload) => hear(payload as Process));
  }
  for (const [id, envId] of workspaceIds.flatMap((id) => envsOf(id).map((env) => [id, env] as const))) {
    const seed = `${envId}\0${id}`;
    if (seeded.has(seed)) continue;
    seeded.add(seed);
    void api
      .listProcesses(id, envId)
      .then((list) => {
        for (const process of list) {
          for (const run of process.runs) {
            const key = runKey(process, run);
            if (!states.has(key)) states.set(key, run.state);
          }
        }
      })
      .catch(() => seeded.delete(seed));
  }
}
