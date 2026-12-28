import type { Process, ProcessRun, ProcessSpec } from "./protocol";

/** A service and the machine it is on. crewd calls it a process, with one run in each place at most. */
export type Service = Process & { envId: string };

/** Where a run is: a worktree's path, or null for the main folder. */
export type Place = string | null;

/** How a run stands, as the window shows it. `failed`: it ended on its own, and not well. `restarting`: also while it waits to, after it fell. */
export type Standing = "stopped" | "starting" | "restarting" | "running" | "paused" | "stopping" | "failed";

/** What was asked of a run, until its machine answers. */
export type Command = "start" | "stop" | "restart" | "resume";

export function standingOf(run: ProcessRun | undefined, asked?: Command | undefined): Standing {
  if (asked === "restart") return "restarting";
  if (asked === "stop" && isOn(standingOf(run))) return "stopping";
  if (asked === "start" && !(run && isOn(standingOf(run)))) return "starting";
  switch (run?.state) {
    case "running":
    case "paused":
      return run.state;
    case "starting":
      // Between one try and the next, after it fell.
      return run.restarts > 0 ? "restarting" : "starting";
    case "crashed":
      return "failed";
    case "exited":
      return run.exitCode === 0 ? "stopped" : "failed";
    default:
      return "stopped";
  }
}

/** Up in any way, or on its way: Stop and Restart are for it, and Start for what is not. */
export const isOn = (standing: Standing): boolean => standing !== "stopped" && standing !== "failed";

/** The icon of its Restart turns: it is getting up, or waits to. */
export const isTurning = (standing: Standing): boolean => standing === "starting" || standing === "restarting";

export const runAt = (service: Service, place: Place): ProcessRun | undefined => service.runs.find((run) => run.worktree === place);

/** It fell and is started again on its own. */
export const isRetry = (run: ProcessRun | undefined): boolean => run?.state === "starting" && run.restarts > 0;

/** It ended, and not well. */
export const errorSaid = (code: number): string => `Ended with an error (code ${code})`;

/** Why a run ended, in plain words. */
export function endSaid({ state, exitCode }: Pick<ProcessRun, "state" | "exitCode">): string {
  const why =
    exitCode === null ? "Ended by the system"
    : exitCode === 0 ? "Ended"
    : exitCode === 127 ? "Command not found (code 127)"
    : exitCode === 126 ? "Command not allowed to run (code 126)"
    : errorSaid(exitCode);
  return state === "crashed" ? `${why}, again and again` : why;
}

type Said = { text: string; failed: boolean };

/** How a service stands over all its runs, for its own page. `named` says a place in a word. */
export function serviceSaid(runs: readonly { place: Place; standing: Standing; run: ProcessRun | undefined }[], named: (place: Place) => string): Said {
  const at = (place: Place) => (place === null ? "" : ` in ${named(place)}`);
  const bad = runs.find(({ standing }) => standing === "failed");
  if (bad?.run) return { text: `${endSaid(bad.run)}${at(bad.place)}`, failed: true };
  const again = runs.find(({ standing, run }) => standing === "restarting" && isRetry(run));
  if (again?.run) return { text: `${endSaid(again.run)}${at(again.place)}, starting again`, failed: again.run.exitCode !== 0 };
  const live = runs.filter(({ standing }) => isOn(standing));
  if (live.length > 1) return { text: `Running in ${live.length} places`, failed: false };
  const [one] = live;
  if (one) return { text: `${one.standing[0]!.toUpperCase()}${one.standing.slice(1)}${at(one.place)}`, failed: false };
  // On its own and well, or by hand.
  return { text: runs.some(({ run }) => run?.state === "exited") ? "Ended" : "Stopped", failed: false };
}

/** What a run starts again with: one that laid its own variables over the service's, such as a port of its own, keeps them. */
export function envAgain(service: Service, run: ProcessRun | undefined): Record<string, string> | undefined {
  return run && Object.entries(run.env).some(([name, value]) => service.env[name] !== value) ? run.env : undefined;
}

/** What is typed of a service. */
export type ServiceForm = { name: string; command: string; folder: string; env: string; restarts: boolean };

export const BLANK_SERVICE: ServiceForm = { name: "", command: "", folder: "", env: "", restarts: true };

const QUOTED = /^(['"])(.*)\1$/s;
const ESCAPES: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\\": "\\\\", '"': '\\"' };
const ESCAPED: Record<string, string> = Object.fromEntries(Object.entries(ESCAPES).map(([is, says]) => [says, is]));

/** A value as `readEnv` reads it back: as it is, or in quotes when it would lose something. Each stays on its own line. */
function written(value: string): string {
  if (/[\n\r]/.test(value)) return `"${value.replace(/[\n\r\\"]/g, (letter) => ESCAPES[letter]!)}"`;
  return value !== value.trim() || QUOTED.test(value) ? `'${value}'` : value;
}

/** In single quotes nothing means anything else; in double ones a backslash writes a line break, a quote or itself. */
function valueOf(text: string): string {
  const [, quote, inside] = QUOTED.exec(text) ?? [];
  if (inside === undefined) return text;
  return quote === "'" ? inside : inside.replace(/\\[nr"\\]/g, (escape) => ESCAPED[escape]!);
}

export const formOfService = ({ name, command, cwd, env, autoRestart }: Process): ServiceForm => ({
  name,
  command,
  folder: cwd,
  env: Object.entries(env)
    .map(([key, value]) => `${key}=${written(value)}`)
    .join("\n"),
  restarts: autoRestart,
});

/** Variables as an env file has them. A blank line or a `#` is passed over; `line` is the first that is not one. */
export function readEnv(text: string): { env: Record<string, string>; line: number | null } {
  const env: Record<string, string> = {};
  for (const [at, raw] of text.split("\n").entries()) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const [, name, value = ""] = /^([A-Za-z_][^\s=]*)\s*=\s*(.*)$/s.exec(line) ?? [];
    if (name === undefined) return { env, line: at + 1 };
    env[name] = valueOf(value);
  }
  return { env, line: null };
}

/** What keeps it from being a service, if anything does. */
export function serviceProblem({ name, command, env }: ServiceForm): string | null {
  if (!name.trim()) return "Give it a name";
  if (!command.trim()) return "Write the command";
  const { line } = readEnv(env);
  return line === null ? null : `Write line ${line} of the environment as NAME=value`;
}

const SPEC: { [Key in keyof ServiceForm]: (form: ServiceForm) => Partial<ProcessSpec> } = {
  name: ({ name }) => ({ name: name.trim() }),
  command: ({ command }) => ({ command: command.trim() }),
  folder: ({ folder }) => ({ cwd: folder.trim() }),
  env: ({ env }) => ({ env: readEnv(env).env }),
  restarts: ({ restarts }) => ({ autoRestart: restarts }),
};

export const specOf = (form: ServiceForm): ProcessSpec => Object.assign({}, ...Object.values(SPEC).map((part) => part(form))) as ProcessSpec;

/** Only what was changed: what an agent changed meanwhile stays as the agent left it. */
export const specChanges = (was: ServiceForm, now: ServiceForm): Partial<ProcessSpec> =>
  Object.assign({}, ...(Object.keys(SPEC) as (keyof ServiceForm)[]).filter((key) => was[key] !== now[key]).map((key) => SPEC[key](now))) as Partial<ProcessSpec>;
