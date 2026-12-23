import { useMemo, useSyncExternalStore } from "react";
import {
  LOCAL,
  canSetUp,
  centralOf,
  choosesMachines,
  envOfNode,
  envOfSession,
  envsOf,
  isOnMachine,
  linkOf,
  machineToTell,
  nodeOf,
  onWorkspacesChanged,
  sharedList,
  subscribeLinks,
  workspaceOn,
} from "../lib/client/registry";
import { isOff, machineState } from "../lib/envText";
import { startMachine } from "../lib/startMachine";
import type { Session } from "../lib/types";
import { UPDATE_FIRST, type WorkspaceMachine } from "../lib/workspaceMachines";

function subscribe(listener: () => void) {
  const links = subscribeLinks(listener);
  const workspaces = onWorkspacesChanged(listener);
  return () => {
    links();
    workspaces();
  };
}

function machinesOf(workspaceId: string, now: number): WorkspaceMachine[] {
  const list = sharedList();
  const one = (envId: string | null, node: string | null, name: string): WorkspaceMachine => {
    const link = envId === null || envId === LOCAL ? null : linkOf(envId);
    const row = envId === null ? null : workspaceOn(workspaceId, envId);
    const placement = list?.placements.find((other) => other.workspaceId === workspaceId && other.node === node);
    const said = list?.words?.find((word) => word.workspaceId === workspaceId && word.node === node)?.on;
    const here = envId === null ? (said ?? Boolean(placement)) : isOnMachine(workspaceId, envId);
    const known = envId === null ? null : startMachine(envId, link, name, row, canSetUp(envId) && choosesMachines(envId), here);
    return {
      key: envId ?? node ?? name,
      name: envId === null ? name : (linkOf(envId)?.name ?? name),
      local: envId === LOCAL,
      envId,
      node,
      here,
      placed: here && Boolean(row?.path ?? placement),
      state: known?.state ?? null,
      repos: known?.repos ?? [],
      away: link && isOff(link) && !link.mismatch ? machineState(link, now) : null,
      reachable: machineToTell(envId) !== null,
    };
  };
  const all = (list?.machines ?? []).map(({ node, name }) => one(envOfNode(node), node, name));
  for (const envId of envsOf(workspaceId)) if (!all.some((machine) => machine.envId === envId)) all.push(one(envId, nodeOf(envId), envId));
  return all.sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

/** Every machine that shares the workspace, this Mac first, and how it is on each. `now`: for how long one has been off. */
export function useMachinesOf(workspaceId: string, now: number): WorkspaceMachine[] {
  const key = useSyncExternalStore(subscribe, () => JSON.stringify(machinesOf(workspaceId, now)));
  return useMemo(() => JSON.parse(key) as WorkspaceMachine[], [key]);
}

/** The machine that keeps the list, by its name; null when it is this Mac's own, or there is none. */
export function centralName(): string | null {
  const central = centralOf(LOCAL);
  return central && central !== LOCAL ? (linkOf(central)?.name ?? null) : (sharedList()?.central?.name ?? null);
}

/** A machine a new workspace can be put on. `blocked`: why it can't be; `note`: what putting it there means now. */
export type NewMachine = { node: string; name: string; local: boolean; blocked: string | null; note: string | null };

function newMachines(): NewMachine[] {
  const central = centralOf(LOCAL);
  // Only with the list's keeper on, and one that knows of it, is there anything to choose.
  if (!central || machineToTell(null) !== central) return [];
  const all = (sharedList()?.machines ?? []).map(({ node, name }): NewMachine => {
    const envId = envOfNode(node);
    const link = envId === null || envId === LOCAL ? null : linkOf(envId);
    const old = link !== null && (link.mismatch || (link.status === "online" && !choosesMachines(link.id)));
    return {
      node,
      name: envId === LOCAL ? "This Mac" : (link?.name ?? name),
      local: envId === LOCAL,
      blocked: old ? UPDATE_FIRST : null,
      note: link && isOff(link) ? "Off. It gets it when it’s back." : null,
    };
  });
  return all.length < 2 ? [] : all.sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

/** The machines to choose from for a new workspace; none when there is only this one. */
export function useNewMachines(): NewMachine[] {
  const key = useSyncExternalStore(subscribeLinks, () => JSON.stringify(newMachines()));
  return useMemo(() => JSON.parse(key) as NewMachine[], [key]);
}

/** The machine of a chat whose workspace was taken off it: it is only read. Null for any other. */
export function useTakenOff({ id, workspaceId }: Pick<Session, "id" | "workspaceId">): { envId: string; name: string } | null {
  const key = useSyncExternalStore(subscribe, () => {
    const envId = envOfSession(id);
    const link = linkOf(envId);
    if (!workspaceOn(workspaceId, envId) || isOnMachine(workspaceId, envId) || (envId !== LOCAL && link?.status !== "online")) return "";
    return JSON.stringify({ envId, name: link?.name ?? "This Mac" });
  });
  return useMemo(() => (key ? (JSON.parse(key) as { envId: string; name: string }) : null), [key]);
}
