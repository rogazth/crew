import { useSyncExternalStore } from "react";
import { client } from "../lib/client";
import { canSetUp, centralOf, choosesMachines, envOfNode, envsOf, getLinks, isOnMachine, linkOf, LOCAL, machineToTell, nodeOf, sharedList, workspaceOn } from "../lib/client/registry";
import { isOff, machineState } from "../lib/envText";
import { PRETENDS } from "../lib/pretend";
import type { Workspace } from "../lib/types";
import { awayText } from "./away";
import { machineName } from "./machines";
import { subscribeHolders } from "./workspaceFolders";
import * as acted from "./workspaceMachines.pretend";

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
  /** How it is there, when there is something to say. */
  fact: string | null;
  bad: boolean;
  /** Why it can't be put there, or taken off it, now. */
  fixed: string | null;
  /** Its Crew, or how it is reached, does not let it be there: it is not offered. */
  unable: boolean;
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
    const setting = on && envId !== null && !row?.path && link?.status !== "connecting";
    const lost = missing.length === 1 ? `Missing ${missing[0]!.name}` : missing.length > 1 ? `Missing ${missing.length} folders` : null;
    const fact = link && isOff(link) ? machineState(link) : setting ? "Setting up" : lost;
    return { id: envId ?? node ?? name, envId, node, local: envId === LOCAL, name: envId === null ? name : machineName(envId), on, fact, bad: missing.length > 0, fixed: null, unable: old };
  };
  const all = (list?.machines ?? []).map(({ node, name }) => one(envOfNode(node), node, name));
  for (const envId of envsOf(workspaceId)) if (!all.some((place) => place.envId === envId)) all.push(one(envId, nodeOf(envId), envId));
  // Those of the person that are in no list with it: a workspace of one is not of the other.
  const apart = getLinks().filter(({ id }) => !all.some((place) => place.envId === id));
  const others = apart.map(({ id, name }): PlaceOf => ({ ...one(id, nodeOf(id), name), on: false, unable: true }));
  const every = PRETENDS ? [...all, ...others].map((place) => withActed(workspaceId, place)) : [...all, ...others];
  const alone = every.filter(({ on }) => on).length === 1;
  const told = ({ envId, unable }: PlaceOf) => unable || !list || machineToTell(envId) !== null;
  return every
    .map((place) => ({ ...place, fixed: place.on && alone ? "It has to be on one" : told(place) ? null : keeperAway() }))
    .sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

/** As the person said it, where crewd could not be told. */
function withActed(workspaceId: string, place: PlaceOf): PlaceOf {
  const on = acted.wordOf(workspaceId, place.id) ?? place.on;
  const setting = on && !place.on && acted.isSettingUp(workspaceId, place.id);
  return { ...place, on, fact: setting ? "Setting up" : on === place.on || on ? place.fact : null };
}

/** That the machine that keeps the list does not answer. */
function keeperAway(): string {
  const central = centralOf(LOCAL);
  return central && central !== LOCAL ? awayText(central) : `${sharedList()?.central?.name ?? "The machine that keeps your workspaces"} is off`;
}

function hearPlaces(listener: () => void) {
  const stops = [subscribeHolders(listener), PRETENDS && acted.hear(listener)];
  return () => stops.forEach((stop) => stop && stop());
}

/** Every machine it is on, and those that share the list it is in. */
export function usePlacesOf(workspaceId: string): PlaceOf[] {
  const key = useSyncExternalStore(hearPlaces, () => JSON.stringify(placesOf(workspaceId)));
  return JSON.parse(key) as PlaceOf[];
}

/** Puts it on a machine, which is asked itself while it is on, so it starts at once; or takes it off. */
export async function putOn(workspaceId: string, { id, envId, node, name, unable }: PlaceOf, on: boolean) {
  // Taken off the last one it is on for real, crewd would refuse.
  const last = !on && !placesOf(workspaceId).some((other) => other.on && other.id !== id && !other.unable);
  if (PRETENDS && (unable || last || acted.wordOf(workspaceId, id) !== null)) return acted.say(workspaceId, id, on);
  if (on && envId !== null && (envId === LOCAL || linkOf(envId)?.status === "online")) {
    await client.request<Workspace>("workspace_prepare", { id: workspaceId }, envId);
    return;
  }
  const whom = machineToTell(envId);
  if (!whom || !node) throw new Error(`${keeperAway()}. Try again when it’s back, or on ${name}.`);
  await client.request("workspace_machine_set", { workspaceId, node, on }, whom);
}

/** The same, by the window's id for the machine. */
export async function putOnMachine(workspaceId: string, envId: string) {
  const place = placesOf(workspaceId).find((one) => one.envId === envId);
  if (!place || place.on || (place.unable && !PRETENDS)) return;
  await putOn(workspaceId, place, true);
}
