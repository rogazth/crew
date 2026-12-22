import { useMemo, useSyncExternalStore } from "react";
import { machineAliases } from "../lib/browser/machines";
import {
  LOCAL,
  envOf,
  envOfNode,
  envsOf,
  getLinks,
  linkOf,
  machineOfSession,
  sharedList,
  subscribeLinks,
  workspaceOn,
  type EnvLink,
} from "../lib/client/registry";

/** One row per daemon the window is talking to, this Mac's included. Re-renders on every latency tick. */
export function useEnvLinks(): EnvLink[] {
  return useSyncExternalStore(subscribeLinks, getLinks);
}

/** The same rows, but only re-rendering when a machine comes, goes or changes state: not on latency. */
export function useEnvStates(): EnvLink[] {
  const signature = useSyncExternalStore(subscribeLinks, stateSignature);
  // The signature is the dependency: a new one means new rows to read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => getLinks(), [signature]);
}

function stateSignature(): string {
  return getLinks()
    .map((link) => [link.id, link.name, link.status, link.mismatch, link.home, link.socksPort, link.host, link.user].join(":"))
    .join("|");
}

/** The machine a workspace is worked on now: its folders, its commands and its new sessions are there. */
export function useEnvOf(workspaceId: string | null): string {
  return useSyncExternalStore(subscribeLinks, () => (workspaceId ? envOf(workspaceId) : LOCAL));
}

/** One machine, re-rendering only when its state changes. Null for this Mac, whose daemon the app keeps up itself. */
export function useLink(envId: string): EnvLink | null {
  const key = useSyncExternalStore(subscribeLinks, () => (envId === LOCAL ? "" : linkKey(envId)));
  return useMemo(() => (key ? linkOf(envId) : null), [envId, key]);
}

function linkKey(envId: string): string {
  const link = linkOf(envId);
  return link ? [envId, link.name, link.status, link.mismatch, link.error ?? "", link.status === "online" ? "" : link.lastSeen].join("|") : envId;
}

/** The machine a workspace is worked on now; null on this Mac. */
export function useWorkspaceLink(workspaceId: string | null): EnvLink | null {
  return useLink(useEnvOf(workspaceId));
}

/** The machine a session runs on; null on this Mac, or for a session not heard of. */
export function useSessionLink(sessionId: string | null): EnvLink | null {
  return useLink(useSyncExternalStore(subscribeLinks, () => (sessionId ? (machineOfSession(sessionId) ?? LOCAL) : LOCAL)));
}

/** Whether a machine answers now. This Mac's daemon is the app's own: it always does. */
export function answers(link: EnvLink | null): boolean {
  return link === null || (link.status === "online" && !link.mismatch);
}

/** The machines that have a workspace, this Mac first, and whether each answers now. */
export function useWorkspaceMachines(workspaceId: string | null): { envId: string; up: boolean }[] {
  const key = useSyncExternalStore(subscribeLinks, () =>
    workspaceId ? envsOf(workspaceId).map((env) => `${env === LOCAL || answers(linkOf(env)) ? "+" : "-"}${env}`).join("|") : "",
  );
  return useMemo(() => (key ? key.split("|").map((item) => ({ envId: item.slice(1), up: item.startsWith("+") })) : []), [key]);
}

/** Each other machine's alias, by its id: the name its pages reach its loopback at. */
export function remoteAliases(links: EnvLink[]): Map<string, string> {
  return machineAliases(links.filter((link) => link.id !== LOCAL));
}

/**
 * The alias of a machine: null for this Mac, undefined
 * while the machine is not known yet, so a page waits rather than loading
 * this Mac's `localhost` in its place.
 */
export function useMachineAlias(envId: string): string | null | undefined {
  const key = useSyncExternalStore(subscribeLinks, () => {
    if (envId === LOCAL) return "local";
    return remoteAliases(getLinks()).get(envId) ?? "unknown";
  });
  return key === "local" ? null : key === "unknown" ? undefined : key;
}

/** A machine with a folder for a workspace. `link` is null for one this window has no connection to. */
export type WorkspacePlace = { key: string; name: string; path: string; link: EnvLink | null };

/** The machines with a folder for the workspace, this Mac first: those the window reaches, then the rest of the shared list's. */
export function placesOf(workspaceId: string): WorkspacePlace[] {
  const places: WorkspacePlace[] = [];
  for (const env of envsOf(workspaceId)) {
    const path = workspaceOn(workspaceId, env)?.path;
    const link = linkOf(env);
    if (path && link) places.push({ key: env, name: link.name, path, link });
  }
  const list = sharedList();
  for (const { workspaceId: id, node, root } of list?.placements ?? []) {
    if (id !== workspaceId || envOfNode(node) !== null) continue;
    places.push({ key: node, name: list?.machines.find((machine) => machine.node === node)?.name ?? "Another machine", path: root, link: null });
  }
  return places;
}

export function useWorkspacePlaces(workspaceId: string): WorkspacePlace[] {
  const key = useSyncExternalStore(subscribeLinks, () =>
    placesOf(workspaceId)
      .map(({ key, name, path, link }) => [key, name, path, link?.status, link?.mismatch].join(":"))
      .join("|"),
  );
  // The key is the dependency: a new one means new rows to read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => placesOf(workspaceId), [key, workspaceId]);
}
