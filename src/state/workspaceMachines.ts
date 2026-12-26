import { useSyncExternalStore } from "react";
import { client } from "../lib/client";
import { canSetUp, centralOf, choosesMachines, envOfNode, envsOf, isOnMachine, linkOf, LOCAL, machineToTell, nodeOf, sharedList, workspaceOn } from "../lib/client/registry";
import { isOff, machineState } from "../lib/envText";
import { tidyPath } from "../lib/newWorkspace";
import type { Workspace } from "../lib/types";
import { homeOn, machineName } from "./machines";
import { subscribeHolders } from "./workspaceFolders";

/** A machine a workspace is on, or could be. */
export type PlaceOf = {
  id: string;
  /** The window's id for it; null for one it has no link to. */
  envId: string | null;
  /** The id it gives itself in the list they share. */
  node: string | null;
  local: boolean;
  name: string;
  on: boolean;
  /** How it is there, or its folder. */
  fact: string | null;
  bad: boolean;
  /** Why it can't be put there, or taken off it, now. */
  fixed: string | null;
};

const lacks = ({ state }: { state: string }) => state === "no-access" || state === "missing";

function placesOf(workspaceId: string): PlaceOf[] {
  const list = sharedList();
  const one = (envId: string | null, node: string | null, name: string): PlaceOf => {
    const link = envId === null || envId === LOCAL ? null : linkOf(envId);
    const row = envId === null ? null : workspaceOn(workspaceId, envId);
    const mine = (other: { workspaceId: string; node: string }) => other.workspaceId === workspaceId && other.node === node;
    const on = envId === null ? (list?.words?.find(mine)?.on ?? list?.placements.some(mine) ?? false) : isOnMachine(workspaceId, envId);
    const old = link !== null && (link.mismatch || (link.status === "online" && !(canSetUp(link.id) && choosesMachines(link.id))));
    const missing = (on && row?.path && row.repos?.filter(lacks)) || [];
    const fact = old
      ? "Needs update"
      : link && isOff(link)
        ? machineState(link)
        : on && envId !== null && !row?.path && link?.status !== "connecting"
          ? "Setting up"
          : missing.length > 0
            ? missing.length === 1
              ? `Missing ${missing[0]!.name}`
              : `Missing ${missing.length} folders`
            : on && envId !== null && row?.path
              ? tidyPath(row.root ?? row.path, homeOn(envId))
              : null;
    return { id: envId ?? node ?? name, envId, node, local: envId === LOCAL, name: envId === null ? name : machineName(envId), on, fact, bad: missing.length > 0, fixed: old ? "Needs update" : null };
  };
  const all = (list?.machines ?? []).map(({ node, name }) => one(envOfNode(node), node, name));
  for (const envId of envsOf(workspaceId)) if (!all.some((place) => place.envId === envId)) all.push(one(envId, nodeOf(envId), envId));
  const alone = all.filter(({ on }) => on).length === 1;
  return all
    .map((place) => ({ ...place, fixed: place.fixed ?? (place.on && alone ? "It has to be on one" : machineToTell(place.envId) === null ? `${keeperName()} is off` : null) }))
    .sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

/** The machine that keeps the list, by its name. */
function keeperName(): string {
  const central = centralOf(LOCAL);
  return central && central !== LOCAL ? machineName(central) : (sharedList()?.central?.name ?? "The machine that keeps your workspaces");
}

/** Every machine it is on, and those that share the list it is in. */
export function usePlacesOf(workspaceId: string): PlaceOf[] {
  const key = useSyncExternalStore(subscribeHolders, () => JSON.stringify(placesOf(workspaceId)));
  return JSON.parse(key) as PlaceOf[];
}

/** Puts it on a machine, which is asked itself while it is on, so it starts at once; or takes it off. */
export async function putOn(workspaceId: string, { envId, node, name }: PlaceOf, on: boolean) {
  if (on && envId !== null && (envId === LOCAL || linkOf(envId)?.status === "online")) {
    await client.request<Workspace>("workspace_prepare", { id: workspaceId }, envId);
    return;
  }
  const whom = machineToTell(envId);
  if (!whom || !node) throw new Error(`${keeperName()} is off. Try again when it’s back, or on ${name}.`);
  await client.request("workspace_machine_set", { workspaceId, node, on }, whom);
}
