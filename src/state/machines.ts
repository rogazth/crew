import { useSyncExternalStore } from "react";
import { canSetUp, centralOf, choosesMachines, envOfNode, envsOf, getLinks, isOnMachine, linkOf, reconnect, remotesLoaded, LOCAL, machineToTell, sharedList, subscribeLinks, wakeAll, type EnvLink } from "../lib/client/registry";
import { isOff, offText } from "../lib/envText";
import { crewHost, remotesHost } from "../lib/host";

/** The computer woke: a link to another machine can look open and be dead, so all of them connect again now. */
export function startMachines() {
  remotesHost()?.onWake(wakeAll);
  // The address book is asked for as the window opens, not once its first list is wanted.
  void remotesLoaded();
}

/** A machine's home folder; null until it has said. */
export const homeOn = (envId: string): string | null => linkOf(envId)?.home ?? null;

/** Whether that machine is the computer this window is on, so both see the same folders: the window's own crewd may be on another. */
export async function isHere(envId: string): Promise<boolean> {
  if (envId !== LOCAL) return false;
  const theirs = homeOn(LOCAL);
  const mine = await crewHost()?.homeDir();
  return Boolean(theirs && mine) && theirs === mine;
}

/** Tries those of a workspace that do not answer again, and does not wait for their next turn. */
export const wakeMachines = (workspaceId: string) => envsOf(workspaceId).forEach((envId) => isOff(linkOf(envId)!) && reconnect(envId));

/** What a machine is called. The window's own crewd has no name, so it is said by its computer. */
export function machineName(envId: string): string {
  const link = linkOf(envId);
  if (envId !== LOCAL) return link?.name ?? envId;
  const { os, hostname } = link?.info ?? {};
  return !hostname || os?.startsWith("macOS") ? "This Mac" : hostname;
}

/** This computer, or another one. */
export const machineIcon = (envId: string) => (envId === LOCAL ? "laptop" : "server");

/** A machine a new workspace can go on. `id`: how it is told, by the id it gives itself in a shared list, or the window's. */
export type MachineChoice = {
  id: string;
  local: boolean;
  name: string;
  /** Why it can't go there. */
  blocked: string | null;
  /** How it is, when it can. */
  fact: string | null;
};

/** `several`: a list is shared, so a workspace can go on any of them. Without one it is made on one, and is that one's. */
export type MachineChoices = { several: boolean; list: MachineChoice[] };

const UPDATE = "Can’t be used";

export function machineChoices(): MachineChoices {
  const order = (a: MachineChoice, b: MachineChoice) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name);
  const central = centralOf(LOCAL);
  if (!sharedList()) return { several: false, list: getLinks().map(alone).sort(order) };
  // Only its keeper can put one on other machines: while it is off, making one here says so.
  if (!central || machineToTell(null) !== central) return { several: false, list: [] };
  const shared = sharedList()!.machines.map(({ node, name }): MachineChoice => {
    const envId = envOfNode(node);
    const link = envId === null || envId === LOCAL ? null : linkOf(envId);
    const old = link !== null && (link.mismatch || (link.status === "online" && !choosesMachines(link.id)));
    return { id: node, local: envId === LOCAL, name: envId ? machineName(envId) : name, blocked: old ? UPDATE : null, fact: link && isOff(link) ? offText(link) : null };
  });
  return { several: true, list: shared.sort(order) };
}

function alone(link: EnvLink): MachineChoice {
  const blocked = link.id === LOCAL ? null : (offText(link) ?? (link.status === "connecting" ? "Connecting" : canSetUp(link.id) ? null : UPDATE));
  return { id: link.id, local: link.id === LOCAL, name: machineName(link.id), blocked, fact: null };
}

export function useMachineChoices(): MachineChoices {
  const key = useSyncExternalStore(subscribeLinks, () => JSON.stringify(machineChoices()));
  return JSON.parse(key) as MachineChoices;
}

/** A machine a workspace is on. `off`: why nothing can be started there now. */
export type WorkspaceMachine = { id: string; name: string; off: string | null };

function machinesOf(workspaceId: string): WorkspaceMachine[] {
  return envsOf(workspaceId)
    .filter((envId) => isOnMachine(workspaceId, envId))
    .map((envId) => {
      const link = linkOf(envId);
      const off = envId === LOCAL || link?.status === "online" ? null : "Connecting";
      return { id: envId, name: machineName(envId), off: (envId !== LOCAL && offText(link)) || off };
    });
}

/** The machines a workspace is on, this window's first. */
export function useMachinesOf(workspaceId: string): WorkspaceMachine[] {
  const key = useSyncExternalStore(subscribeLinks, () => JSON.stringify(machinesOf(workspaceId)));
  return JSON.parse(key) as WorkspaceMachine[];
}

/** The same, where there is one to choose: what is on `envId` has no other to be on in most, and then none is said. */
export function useMachinesToChoose(workspaceId: string, envId: string): WorkspaceMachine[] | null {
  const machines = useMachinesOf(workspaceId);
  return machines.some(({ id }) => id !== envId) ? machines : null;
}
