// Which machines a workspace is on, as its settings and "New workspace" say it: how it is on each one, and whether it
// can be put there or taken off it now.
import { lackingRepos, midSentence, type MachineState } from "./startMachine";
import type { WorkspaceRepo } from "./protocol";

export type WorkspaceMachine = {
  key: string;
  name: string;
  local: boolean;
  /** The window's id for it; null for one it has no connection to. */
  envId: string | null;
  /** The id it gives itself, for the machine that keeps the list. */
  node: string | null;
  /** Whether the workspace is on it, or about to be. */
  here: boolean;
  /** Whether it has its folder there, as far as is known. */
  placed: boolean;
  /** Null for one this window has no connection to. */
  state: MachineState | null;
  repos: WorkspaceRepo[];
  /** How long it has been off, in words; null while it is on. */
  away: string | null;
  /** Someone can be told of a change now: Central, or the machine itself. */
  reachable: boolean;
};

/** Of a machine whose Crew is from before workspaces were put on machines: where it is brought up to date. */
export const UPDATE_FIRST = "Its Crew is out of date. Update it in Settings › Machines.";

/** The machines a workspace goes on, in a few words: their names while they fit. */
export const machinesText = (names: string[]) => (names.length > 2 ? `${names.length} machines` : names.join(" and "));

/** What the menu that adds a machine says under its name: why it can't be, or that it waits for it. */
export function addNote(machine: WorkspaceMachine, central: string | null): string | null {
  if (machine.state === "update") return UPDATE_FIRST;
  return blockedBy(machine, [], central) ?? (machine.away !== null ? `${machine.away}. It gets it when it’s back.` : null);
}

export type MachineLine = { text: string; tone: "quiet" | "busy" | "problem" };

export const SETTING_UP: MachineLine = { text: "Setting up…", tone: "busy" };

/** How it is on one it is on. */
export function machineLine(machine: WorkspaceMachine): MachineLine {
  const { state, away } = machine;
  if (state === "update") return { text: `Update Crew on ${midSentence(machine.name)}`, tone: "quiet" };
  if (away !== null) return { text: machine.placed ? away : `${away}. It gets it when it’s back.`, tone: "quiet" };
  if (state === "cloning" || (state !== null && !machine.placed)) return SETTING_UP;
  if (state === "connecting") return { text: "Connecting…", tone: "quiet" };
  const lacking = lackingRepos(machine.repos);
  if (lacking.length > 0) return { text: lacking.length === 1 ? `Missing ${lacking[0]!.name}` : `Missing ${lacking.length} repositories`, tone: "problem" };
  return { text: "Ready", tone: "quiet" };
}

/** Why it can't be put on the machine or taken off it now; null when it can. */
export function blockedBy(machine: WorkspaceMachine, all: WorkspaceMachine[], central: string | null): string | null {
  if (machine.here && all.filter((one) => one.here).length === 1) return "It has to be on at least one machine.";
  if (machine.state === "update") return `Update Crew on ${midSentence(machine.name)} first.`;
  if (!machine.reachable) return `${central ?? "The machine that keeps your workspaces"} is off. Try again when it’s back.`;
  return null;
}

export const removeText = (workspace: string, machine: string) => ({
  title: `Remove “${workspace}” from ${midSentence(machine)}?`,
  description: "What its agents are doing there stops. Its chats stay to read, and go on if you set it up there again. No files are deleted.",
  action: "Remove",
});
