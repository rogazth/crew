import type { Place } from "./tabs";
import type { MachineList } from "./machineLists";
import { lookAtRoutines, useRoutines } from "./routines";
import { lookAtServices, useServices } from "./services";
import { onWorkspaceListed, useWorkspaces } from "./workspaces";

/** A routine or a service, as something to go to. */
export type Thing = { id: string; name: string; workspaceId: string; place: Place };

/** Reads the routines and services of every workspace, and of those that come until the answer ends it: the window knows only those of the ones it showed. */
export function lookAtThings(): () => void {
  const look = (id: string) => {
    lookAtRoutines(id);
    lookAtServices(id);
  };
  for (const { id } of useWorkspaces.getState().list) look(id);
  return onWorkspaceListed(look);
}

type Lists = { rows: Record<string, { name: string }>; lists: Record<string, MachineList[]> };

/** Those of every workspace, as they are now. */
export function thingsNow(): Thing[] {
  const workspaces = useWorkspaces.getState().list;
  const of = (place: Place, { rows, lists }: Lists): Thing[] =>
    workspaces.flatMap(({ id: workspaceId }) => (lists[workspaceId] ?? []).flatMap(({ ids }) => ids.map((id) => ({ id, name: rows[id]!.name, workspaceId, place }))));
  return [...of("routines", useRoutines.getState()), ...of("services", useServices.getState())];
}
