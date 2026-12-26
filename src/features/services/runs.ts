import { useShallow } from "zustand/shallow";
import { isOn, runAt, standingOf, type Place, type Service, type Standing } from "../../lib/services";
import type { ProcessRun } from "../../lib/protocol";
import { folderName, type Tree } from "../../lib/newSession";
import { runKey, shownRun, useServicesAsked } from "../../state/services";
import { treesKey, useTrees } from "../../state/worktrees";

/** A place a service can run in, and how it stands there. */
export type Spot = { place: Place; name: string; run: ProcessRun | undefined; standing: Standing };

const NO_TREES: Tree[] = [];

/** Every place: the main folder, each worktree, and one that is gone where it still runs. */
export function useSpots(service: Service): Spot[] {
  const trees = useTrees((state) => state[treesKey(service.workspaceId, service.envId)]) ?? NO_TREES;
  const gone = service.runs.flatMap(({ worktree }) => (worktree !== null && !trees.some((tree) => tree.path === worktree) ? [{ path: worktree, name: folderName(worktree) }] : []));
  const places = [{ path: null, name: "Main folder" }, ...trees, ...gone];
  const commands = useServicesAsked(useShallow((state) => places.map(({ path }) => state.commands[runKey(service.id, path)])));
  const fallen = useServicesAsked(useShallow((state) => places.map(({ path }) => state.fallen[runKey(service.id, path)])));
  const spots = places.map(({ path: place, name }, at) => {
    const run = shownRun(runAt(service, place), fallen[at]);
    return { place, name, run, standing: standingOf(run, commands[at]) };
  });
  return spots.filter(({ place, standing }) => standing !== "stopped" || !gone.some((tree) => tree.path === place));
}

export const liveSpots = (spots: readonly Spot[]): Spot[] => spots.filter(({ standing }) => isOn(standing));
/** On, or fallen and not started again. */
export const shownSpots = (spots: readonly Spot[]): Spot[] => spots.filter(({ standing }) => standing !== "stopped");

/** What went wrong with the last thing asked of a service, wherever it has run. */
export const useRunProblem = (service: Service): string | undefined =>
  useServicesAsked((state) => [null, ...service.runs.map((run) => run.worktree)].map((place) => state.problems[runKey(service.id, place)]).find(Boolean));
