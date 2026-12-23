import { useMemo, useSyncExternalStore } from "react";
import { LOCAL, envOfNode, envsOf, isOnMachine, linkOf, onWorkspacesChanged, sharedList, subscribeLinks, workspaceOn } from "../lib/client/registry";
import type { CentralPlacedRepo, CentralRepo, WorkspaceRepo } from "../lib/protocol";
import { acrossMachines, type PlacedRepo, type RepoMachine } from "../lib/workspaceRepos";

function subscribe(listener: () => void) {
  const links = subscribeLinks(listener);
  const workspaces = onWorkspacesChanged(listener);
  return () => {
    links();
    workspaces();
  };
}

const placed = ({ key, also, name, state, origin, path, error }: WorkspaceRepo | CentralPlacedRepo): PlacedRepo => ({
  key,
  also,
  name,
  state,
  origin,
  path,
  error: error ?? null,
});

/**
 * Every machine that shares the workspace, this Mac first, then by name. One
 * that is on says itself what it has; the rest, what the shared list last heard.
 */
function machinesOf(workspaceId: string): RepoMachine[] {
  const list = sharedList();
  const placements = (list?.placements ?? []).filter((one) => one.workspaceId === workspaceId);
  const one = (envId: string | null, node: string | null, name: string): RepoMachine => {
    const link = envId === null ? null : linkOf(envId);
    const on = envId === LOCAL || (link?.status === "online" && !link.mismatch);
    const row = envId === null ? null : workspaceOn(workspaceId, envId);
    const placement = placements.find((other) => other.node === node);
    const said = list?.words?.find((word) => word.workspaceId === workspaceId && word.node === node);
    const repos = on || !placement ? row?.path ? (row.repos ?? []) : [] : (placement.repos ?? []);
    return {
      key: envId ?? node ?? name,
      name: link?.name ?? name,
      local: envId === LOCAL,
      envId,
      on,
      here: envId === null ? (said?.on ?? Boolean(placement)) : isOnMachine(workspaceId, envId),
      repos: repos.map(placed),
    };
  };
  const machines = (list?.machines ?? []).map(({ node, name }) => one(envOfNode(node), node, name));
  for (const envId of envsOf(workspaceId)) {
    if (!machines.some((machine) => machine.envId === envId)) machines.push(one(envId, null, envId));
  }
  return machines.sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

/** What the workspace works with on every machine. With fewer than two, there is only the workspace's own row to show. */
export function useReposAcross(workspaceId: string) {
  const key = useSyncExternalStore(subscribe, () =>
    JSON.stringify([machinesOf(workspaceId), sharedList()?.workspaces?.find((one) => one.workspaceId === workspaceId)?.repos ?? []]),
  );
  return useMemo(() => {
    const [machines, listed] = JSON.parse(key) as [RepoMachine[], CentralRepo[]];
    return { machines, ...acrossMachines(machines, listed) };
  }, [key]);
}

/** Whether what is made here goes to more machines than this Mac. */
export const useSharesList = () => useSyncExternalStore(subscribeLinks, () => (sharedList()?.machines.length ?? 0) > 1);
