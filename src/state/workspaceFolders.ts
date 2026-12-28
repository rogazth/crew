import { useSyncExternalStore } from "react";
import { client } from "../lib/client";
import { envOf, envOfNode, envsOf, isOnMachine, linkOf, LOCAL, onWorkspacesChanged, sharedList, subscribeLinks, workspaceOn } from "../lib/client/registry";
import { addressOf, gitOf, keyOf, markOf, tidyPath, type Git, type Mark } from "../lib/newWorkspace";
import { PRETENDS } from "../lib/pretend";
import type { CentralPlacedRepo, RepoSource, WorkspaceRepo } from "../lib/protocol";
import { isCopy, OTHER_REPOSITORY, problemDetail, problemText } from "../lib/repoState";
import type { Workspace } from "../lib/types";
import { acrossMachines, acrossSummary, removesOn, type PlacedRepo, type RepoMachine } from "../lib/workspaceRepos";
import { isOwn } from "./gitAccounts";
import { homeOn, machineName } from "./machines";
import * as acted from "./workspaceFolders.pretend";

/** A folder or repository a workspace works with, as its list says it. */
export type HeldFolder = {
  key: string;
  /** Whose git it comes from; null is a folder. */
  git: Mark | null;
  name: string;
  /** Where it is, how it is, or what is wrong with it. */
  fact: string;
  bad: boolean;
  /** Being copied now. */
  busy: boolean;
  /** What git said, or its whole address. */
  detail: string;
  /** Every spelling of it, to tell what is here already. */
  keys: string[];
  /** The machine to ask for another copy, and its key there; null when there is none to make. */
  retry: { envId: string; key: string } | null;
  /** The machine to ask to take it out; null while none can be asked. */
  remove: { envId: string; key: string } | null;
};

export function subscribeHolders(listener: () => void) {
  const stop = [subscribeLinks(listener), onWorkspacesChanged(listener)];
  return () => stop.forEach((one) => one());
}

const failed = (repo: Pick<WorkspaceRepo, "state">) => repo.state === "no-access" || repo.state === "missing";
const placed = ({ key, also, name, state, origin, path, error }: WorkspaceRepo | CentralPlacedRepo): PlacedRepo => ({ key, also, name, state, origin, path, error: error ?? null });

/** Every machine that shares the workspace, this one first. One that is on says itself what it has; the rest, what the shared list last heard. */
function machinesOf(workspaceId: string): RepoMachine[] {
  const list = sharedList();
  const one = (envId: string | null, node: string | null, name: string): RepoMachine => {
    const link = envId === null ? null : linkOf(envId);
    const on = envId === LOCAL || (link?.status === "online" && !link.mismatch);
    const row = envId === null ? null : workspaceOn(workspaceId, envId);
    const mine = (other: { workspaceId: string; node: string }) => other.workspaceId === workspaceId && other.node === node;
    const placement = list?.placements.find(mine);
    const repos = on || !placement ? (row?.path ? (row.repos ?? []) : []) : (placement.repos ?? []);
    return {
      key: envId ?? node ?? name,
      name: envId === null ? name : machineName(envId),
      local: envId === LOCAL,
      envId,
      on,
      here: envId === null ? (list?.words?.find(mine)?.on ?? Boolean(placement)) : isOnMachine(workspaceId, envId),
      repos: repos.map(placed),
    };
  };
  const machines = (list?.machines ?? []).map(({ node, name }) => one(envOfNode(node), node, name));
  for (const envId of envsOf(workspaceId)) if (!machines.some((machine) => machine.envId === envId)) machines.push(one(envId, null, envId));
  return machines.sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
}

/** By its name alone, for one that has an address as for one that is a folder. */
const titleOf = ({ url, name }: Pick<WorkspaceRepo, "url" | "name">) => (url && !/^(file:|[/~])/i.test(url) ? addressOf(url).split("/").at(-1)! : name);
/** The second line of one from a git that is known: where on it. */
const onGit = (git: Git, address: string) => `${git}, ${addressOf(address).split("/").slice(1).join("/")}`;
const retries = (repo: PlacedRepo) => failed(repo) && isCopy(repo);

/** On one machine only, so there is no other to tell apart. */
function onOne(envId: string, repo: WorkspaceRepo): HeldFolder {
  const wrong = problemText(repo);
  const git = isCopy(repo) ? gitOf(repo.url ?? "") : null;
  const where = git ? onGit(git, repo.url!) : isCopy(repo) ? addressOf(repo.url ?? "") : tidyPath(repo.path, homeOn(envId));
  const ask = { envId, key: repo.key };
  return {
    key: repo.key,
    git: isCopy(repo) ? markOf(repo.url ?? "") : null,
    name: titleOf(repo),
    fact: repo.state === "cloning" ? "Copying" : (wrong ?? where),
    bad: failed(repo),
    busy: repo.state === "cloning",
    detail: problemDetail(repo) ?? repo.url ?? repo.path,
    keys: [repo.key, ...repo.also],
    retry: retries(placed(repo)) ? ask : null,
    remove: ask,
  };
}

function onSeveral(workspaceId: string, machines: RepoMachine[]): HeldFolder[] {
  const listed = sharedList()?.workspaces?.find((one) => one.workspaceId === workspaceId)?.repos ?? [];
  const { repos, folders } = acrossMachines(machines, listed);
  return [
    ...repos.map((repo): HeldFolder => {
      const { label, tone } = acrossSummary(repo);
      const git = gitOf(repo.key);
      const wrong = repo.at.find((place) => place.repo && failed(place.repo));
      const again = repo.at.find((place) => place.repo && retries(place.repo) && place.machine.on && place.machine.envId);
      const from = removesOn(machines, (machine) => repo.at.some((place) => place.machine === machine && place.repo !== null));
      return {
        key: repo.key,
        git: markOf(repo.key),
        name: repo.key.split("/").at(-1)!,
        // Ready is the normal case, so where it comes from is said instead.
        fact: git && tone === "ok" && label.startsWith("Ready") ? onGit(git, repo.key) : label.replace(/…$/, ""),
        bad: tone === "problem",
        busy: tone === "busy",
        detail: (wrong?.repo && (problemDetail(wrong.repo) ?? problemText(wrong.repo))) || repo.key,
        keys: repo.keys,
        retry: again ? { envId: again.machine.envId!, key: again.repo!.key } : null,
        // Each machine knows it by the key it gave it.
        remove: from ? { envId: from, key: repo.at.find((place) => place.machine.envId === from)?.repo?.key ?? repo.key } : null,
      };
    }),
    ...folders.flatMap(({ machine, folders: own }) =>
      own.map((folder): HeldFolder => {
        const from = removesOn(machines, (one) => one === machine);
        const path = tidyPath(folder.path, machine.envId && homeOn(machine.envId));
        return {
          key: `${machine.key} ${folder.key}`,
          git: null,
          name: folder.name,
          fact: problemText(folder) ?? `${path} on ${machine.name}`,
          bad: failed(folder),
          busy: false,
          detail: folder.path,
          keys: [folder.key],
          retry: null,
          remove: from ? { envId: from, key: folder.key } : null,
        };
      }),
    ),
  ];
}

export const foldersOf = (workspaceId: string): HeldFolder[] => (PRETENDS ? acted.foldersWith(workspaceId, onMachines(workspaceId)) : onMachines(workspaceId));

function onMachines(workspaceId: string): HeldFolder[] {
  const machines = machinesOf(workspaceId);
  if (machines.length > 1) return onSeveral(workspaceId, machines);
  const envId = envOf(workspaceId);
  const row = workspaceOn(workspaceId, envId);
  if (row && !row.repos) return [theOnly(envId, row)];
  return (row?.repos ?? []).map((repo) => onOne(envId, repo));
}

/** On a machine with an older Crew a workspace is one folder, and stays it. */
const theOnly = (envId: string, { path }: Workspace): HeldFolder => ({
  key: path,
  git: null,
  name: path.split("/").filter(Boolean).at(-1) ?? path,
  fact: tidyPath(path, homeOn(envId)),
  bad: false,
  busy: false,
  detail: path,
  keys: [],
  retry: null,
  remove: PRETENDS ? { envId, key: path } : null,
});

/** That machine gives a workspace one folder and no more: its Crew is from before it could have several. */
const hasOne = (workspaceId: string): boolean => {
  const row = workspaceOn(workspaceId, envOf(workspaceId));
  return row !== null && !row.repos;
};

function hearFolders(listener: () => void) {
  const stops = [subscribeHolders(listener), PRETENDS && acted.hear(listener)];
  return () => stops.forEach((stop) => stop && stop());
}

/** Whether what it works with can be changed. */
export const useCanChange = (workspaceId: string): boolean => useSyncExternalStore(hearFolders, () => PRETENDS || !hasOne(workspaceId));

/** What a workspace works with, on every machine it is on. */
export function useFoldersOf(workspaceId: string): HeldFolder[] {
  const key = useSyncExternalStore(hearFolders, () => JSON.stringify(foldersOf(workspaceId)));
  return JSON.parse(key) as HeldFolder[];
}

export async function addFolder(workspaceId: string, source: RepoSource, envId: string) {
  if (!PRETENDS || (!hasOne(workspaceId) && !isOwn(source))) return client.request("workspace_repo_add", { id: workspaceId, ...source }, envId);
  const place = source.url ?? source.path!;
  const git = source.url ? gitOf(source.url) : null;
  const key = source.url ? keyOf(source.url) : place;
  const drawn: HeldFolder = {
    key,
    git,
    name: place.replace(/\.git$/, "").split("/").filter(Boolean).at(-1) ?? place,
    fact: git ? onGit(git, place) : source.url ? addressOf(place) : tidyPath(place, homeOn(envId)),
    bad: false,
    busy: false,
    detail: source.url ? addressOf(place) : place,
    keys: source.url ? [key] : [],
    retry: null,
    remove: { envId, key },
  };
  acted.add(workspaceId, source, drawn, foldersOf(workspaceId));
}

/** Its files stay where they are. */
export async function removeFolder(workspaceId: string, { remove }: HeldFolder) {
  if (!remove) throw new Error("The machine it is on is off");
  if (PRETENDS && (hasOne(workspaceId) || acted.holds(workspaceId, remove.key))) acted.remove(workspaceId, remove.key);
  else await client.request("workspace_repo_remove", { id: workspaceId, key: remove.key }, remove.envId);
}

export async function retryFolder(workspaceId: string, { name, retry }: HeldFolder) {
  if (!retry) return;
  const tried = await client.request<WorkspaceRepo>("workspace_repo_retry", { id: workspaceId, key: retry.key }, retry.envId);
  // Its folder still holds the other one: nothing was copied.
  if (tried.error === OTHER_REPOSITORY) throw new Error(`The other repository is still in the folder of “${name}”. Move it first.`);
}
