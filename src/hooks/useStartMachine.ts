import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  LOCAL,
  canSetUp,
  envOfNode,
  envsOf,
  getLinks,
  isOnMachine,
  onWorkspacesChanged,
  sharedList,
  startOf,
  subscribeLinks,
  workspaceOn,
} from "../lib/client/registry";
import { isOff } from "../lib/envText";
import { onSetup, setUp, setupOf } from "../lib/machineSetup";
import { startMachine, type StartMachine } from "../lib/startMachine";

function subscribe(listener: () => void) {
  const links = subscribeLinks(listener);
  const workspaces = onWorkspacesChanged(listener);
  return () => {
    links();
    workspaces();
  };
}

/** The machines a workspace's session can start on: those that have it, and those that share its list. */
function machinesOf(workspaceId: string): StartMachine[] {
  const has = new Set(envsOf(workspaceId));
  const shares = new Set((sharedList()?.machines ?? []).map((machine) => envOfNode(machine.node)));
  // This Mac, then by name: the connections come in whatever order they were made.
  const links = [...getLinks()].sort((a, b) => Number(b.id === LOCAL) - Number(a.id === LOCAL) || a.name.localeCompare(b.name));
  return links.flatMap((link) => {
    const row = workspaceOn(workspaceId, link.id);
    // One that shares the list and has not said it holds this one yet can't be picked; while it is off, it shows.
    if (!has.has(link.id) && !(shares.has(link.id) && (row || isOff(link)))) return [];
    return [startMachine(link.id, link.id === LOCAL ? null : link, link.name, row, canSetUp(link.id), isOnMachine(workspaceId, link.id))];
  });
}

export type StartMachines = {
  machines: StartMachine[];
  /** The one of them `envId` is. */
  current: StartMachine | null;
  /** The machine remembered for the workspace, while it is off and another stands in. */
  away: StartMachine | null;
};

export function useStartMachines(workspaceId: string, envId: string): StartMachines {
  const key = useSyncExternalStore(subscribe, () => {
    const { env, away } = startOf(workspaceId);
    return JSON.stringify([machinesOf(workspaceId), env === envId ? away : null]);
  });
  return useMemo(() => {
    const [machines, away] = JSON.parse(key) as [StartMachine[], string | null];
    return {
      machines,
      current: machines.find((machine) => machine.envId === envId) ?? null,
      away: machines.find((machine) => machine.envId === away) ?? null,
    };
  }, [key, envId]);
}

/** Making a workspace ready on a machine: what is under way, what failed, and `run` to ask for it (`setUp`). */
export function useMachineSetup(workspaceId: string) {
  const { busy, failed } = useSyncExternalStore(onSetup, () => setupOf(workspaceId));
  const run = useCallback((envId: string) => void setUp(workspaceId, envId), [workspaceId]);
  return { busy, failed, run };
}
