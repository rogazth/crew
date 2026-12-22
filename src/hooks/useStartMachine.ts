import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import * as api from "../lib/api";
import {
  LOCAL,
  canSetUp,
  envOfNode,
  envsOf,
  getLinks,
  onWorkspacesChanged,
  sharedList,
  startOf,
  subscribeLinks,
  workspaceOn,
} from "../lib/client/registry";
import { isOff } from "../lib/envText";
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
    return [startMachine(link.id, link.id === LOCAL ? null : link, link.name, row, canSetUp(link.id))];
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

/**
 * Making a workspace ready on a machine: its folder and its repositories.
 * Asked again, only what failed is tried again. `error` is why the machine
 * could not be asked; how each repository went is in the workspace.
 */
export function useMachineSetup(workspaceId: string) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ envId: string; error: string } | null>(null);
  const run = useCallback(
    (envId: string) => {
      setBusy(envId);
      setFailed(null);
      api
        .prepareWorkspace(workspaceId, envId)
        .catch((error: unknown) => {
          const text = error instanceof Error ? error.message : String(error);
          // A Crew from before this was possible.
          setFailed({ envId, error: text.includes("Unknown method") ? "update" : text });
        })
        .finally(() => setBusy(null));
    },
    [workspaceId],
  );
  return { busy, failed, run };
}
