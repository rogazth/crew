// What a machine is to a workspace's next session, as the start screen's
// machine selector says it.
import type { EnvLink } from "./client/registry";
import { lastSeenText } from "./envText";
import type { Workspace, WorkspaceRepo } from "./protocol";

/**
 * `ready` it can start at once; `setup` the workspace isn't on it, and can be put there;
 * `cloning` its repositories are on their way; `missing` one of them isn't
 * there, and it can still be used; `connecting` it may answer in a moment;
 * `off` and `update` cannot be picked.
 */
export type MachineState = "ready" | "setup" | "cloning" | "missing" | "connecting" | "off" | "update";

export type StartMachine = {
  envId: string;
  name: string;
  state: MachineState;
  /** Whether the workspace is on it, or about to be. */
  here: boolean;
  /** When it last answered, while it is off. */
  lastSeen: number | null;
  /** The workspace's repositories as that machine has them; none while it has no folder. */
  repos: WorkspaceRepo[];
  /** How many of them setting it up would bring; 0 while it has its folder, or when there are none to bring. */
  toCopy: number;
};

const lacks = (repo: WorkspaceRepo) => repo.state === "no-access" || repo.state === "missing";

export const lackingRepos = (repos: WorkspaceRepo[]) => repos.filter(lacks);

/**
 * `link` is the machine's connection, null for this Mac, whose daemon the app
 * keeps up itself. `row` is the workspace as it has it. `canSetUp`: its Crew
 * knows how to make the workspace's folder. `here`: someone put it there.
 */
export function startMachine(
  envId: string,
  link: EnvLink | null,
  name: string,
  row: Workspace | null,
  canSetUp: boolean,
  here = Boolean(row?.path),
): StartMachine {
  const base = { envId, name, here, lastSeen: null, repos: [], toCopy: 0 };
  if (link?.mismatch) return { ...base, state: "update" };
  if (link?.status === "offline") return { ...base, state: "off", lastSeen: link.lastSeen };
  const repos = row?.path ? (row.repos ?? []) : [];
  if (link?.status === "connecting") return { ...base, repos, state: "connecting" };
  // Put there, and its folder not made yet: it is getting ready by itself.
  if (!row?.path && here) return { ...base, state: "cloning" };
  if (!row?.path) return { ...base, toCopy: row?.toCopy ?? 0, state: canSetUp ? "setup" : "update" };
  const state = repos.some((repo) => repo.state === "cloning") ? "cloning" : repos.some(lacks) ? "missing" : "ready";
  return { ...base, repos, state };
}

export const pickable = (machine: StartMachine) => machine.state !== "off" && machine.state !== "update";

/** The line under its name in the selector; empty while there is nothing to add. */
export function machineNote(machine: StartMachine, now = Date.now()): string {
  switch (machine.state) {
    case "ready":
      return "";
    case "setup":
      return "";
    case "cloning":
      return "Setting up…";
    case "missing": {
      const lacking = lackingRepos(machine.repos);
      return lacking.length === 1 ? `Missing ${lacking[0]!.name}` : `Missing ${lacking.length} repositories`;
    }
    case "connecting":
      return "Connecting…";
    case "off": {
      const seen = lastSeenText(machine, now);
      return seen ? `Off, ${seen}` : "Off";
    }
    case "update":
      return `Update Crew on ${machine.name}`;
  }
}

/**
 * The machines bringing the workspace's repositories now, for the clip over the composer. `busy`: the one just asked,
 * whose copies haven't started. One that is off brings nothing, and one that failed is not on its way.
 */
export const settingUp = (machines: StartMachine[], busy: string | null) =>
  machines.filter((machine) => machine.state === "cloning" || (machine.envId === busy && machine.state === "setup" && machine.toCopy > 0));

/** A machine's name inside a sentence. */
export const midSentence = (name: string) => (name === "This Mac" ? "this Mac" : name);

export const settingUpText = (machines: Pick<StartMachine, "name">[]) =>
  machines.length === 1 ? `Setting up on ${midSentence(machines[0]!.name)}…` : `Setting up on ${machines.length} machines…`;

/** What a machine says of a repository it doesn't have. */
export function lackText(machine: string, repo: WorkspaceRepo): string {
  return repo.state === "missing" ? `${repo.name} is missing on ${machine}` : `${machine} has no access to ${repo.name}`;
}

/** Its whole address and what went wrong, for who points at the line. */
export function lackDetail(repo: WorkspaceRepo): string | undefined {
  // A repository with no address has a key that only its own machine can read.
  const address = repo.url ?? (/^(local|folder):/.test(repo.key) ? null : repo.key);
  return [address, repo.error].filter(Boolean).join("\n") || undefined;
}

/** A message waiting to go to `envId`. */
export type Held = { envId: string; lacking: boolean };

/** What it does now. `drop`: the person decides again. A message never puts the workspace on a machine by itself. */
export function heldSend(
  held: Held,
  now: { envId: string; state: MachineState | undefined; busy: boolean; failed: boolean; uploading: boolean },
): "drop" | "wait" | "send" {
  // Another machine than the one asked for, or that one gone.
  if (held.envId !== now.envId || now.state === "off" || now.state === "update") return "drop";
  // It was being set up and could not be: which repository it is shows above the message.
  if (now.failed || (now.state === "missing" && !held.lacking)) return "drop";
  if (now.uploading || now.busy || now.state === "cloning" || now.state === "connecting") return "wait";
  if (now.state === "setup") return "drop";
  return "send";
}
