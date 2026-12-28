import { useSyncExternalStore } from "react";
import { apart } from "../lib/apart";
import { envsOf, subscribeLinks } from "../lib/client/registry";
import type { Workspace } from "../lib/types";
import { machineName } from "./machines";
import { useWorkspaces } from "./workspaces";

const machineOf = ({ id }: Workspace) => {
  const [first] = envsOf(id);
  return first && machineName(first);
};
const folderOf = ({ root, path }: Workspace) => (root || path).split("/").at(-1);

/** What tells apart the workspaces that share a name: their machine, or on the same one their folder. Home has its house for that. */
export function placesNow(): Record<string, string> {
  const { list } = useWorkspaces.getState();
  const homes = list.filter((row) => row.home).length;
  const facts = apart(list, ({ name }) => name, [machineOf, folderOf]);
  return Object.fromEntries(list.flatMap(({ id, home }, at) => (facts[at] && !(home && homes === 1) ? [[id, facts[at]]] : [])));
}

function hearPlaces(hear: () => void) {
  const offs = [subscribeLinks(hear), useWorkspaces.subscribe(hear)];
  return () => offs.forEach((off) => off());
}

/** By workspace: where it is, of those that share a name with another. */
export function useWorkspacePlaces(): Record<string, string> {
  const key = useSyncExternalStore(hearPlaces, () => JSON.stringify(placesNow()));
  return JSON.parse(key) as Record<string, string>;
}
