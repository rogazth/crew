import { useEffect, useSyncExternalStore } from "react";
import { envsOf, subscribeLinks } from "../lib/client/registry";
import { isOn, standingOf, type Place, type Service } from "../lib/services";
import { runKey, useServices, useServicesAsked, watchServices } from "./services";
import { useWorkspaces } from "./workspaces";

export type ServiceRun = { service: Service; place: Place };

const workspacesOn = (envId: string) =>
  useWorkspaces
    .getState()
    .list.flatMap(({ id }) => (envsOf(id).includes(envId) ? id : []))
    .join("\n");

/** The services that run on a machine now, of every workspace. Listed for as long as it is on screen. */
export function useRunsOn(envId: string): readonly ServiceRun[] {
  useWorkspaces((state) => state.list);
  const on = useSyncExternalStore(subscribeLinks, () => workspacesOn(envId));
  useEffect(() => {
    const stops = on.split("\n").filter(Boolean).map(watchServices);
    return () => stops.forEach((stop) => stop());
  }, [on]);
  const services = useServices((state) => state.rows);
  return Object.values(services)
    .filter((service) => service.envId === envId)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .flatMap((service) => service.runs.filter((run) => isOn(standingOf(run))).map((run) => ({ service, place: run.worktree })));
}

export const useStanding = ({ service, place }: ServiceRun) => {
  const key = runKey(service.id, place);
  const asked = useServicesAsked((state) => state.commands[key]);
  const problem = useServicesAsked((state) => state.problems[key]);
  return { standing: standingOf(service.runs.find((run) => run.worktree === place), asked), problem };
};
