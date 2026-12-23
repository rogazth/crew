// A workspace's repositories and folders over every machine that shares it, as its settings show them: a repository
// once, with how it is on each machine, and a folder with no address under the one machine it is on.
import { isCopy, problemDetail, problemText, type RepoState } from "./newWorkspace";
import { midSentence } from "./startMachine";
import type { CentralPlacedRepo, CentralRepo, WorkspaceRepo } from "./protocol";

/** A repository as one machine has it. */
export type PlacedRepo = Omit<CentralPlacedRepo, "error"> & Pick<WorkspaceRepo, "error">;

export type RepoMachine = {
  key: string;
  name: string;
  local: boolean;
  /** The window's id for it; null for one it has no connection to. */
  envId: string | null;
  /** Whether it can be asked now. */
  on: boolean;
  /** Whether the workspace is on it, or about to be: only those have its repositories. */
  here: boolean;
  repos: PlacedRepo[];
};

/** A repository of the workspace, and what each machine has of it. */
export type RepoAcross = { key: string; keys: string[]; name: string; at: { machine: RepoMachine; repo: PlacedRepo | null }[] };

export type FoldersOf = { machine: RepoMachine; folders: PlacedRepo[] };

/** One with no address: it can't be copied anywhere else, so it is only on its machine. */
export const isOnlyThere = (key: string) => /^(local|folder):/.test(key);

/** `listed`: what the list every machine shares says the workspace works with. */
export function acrossMachines(machines: RepoMachine[], listed: CentralRepo[]): { repos: RepoAcross[]; folders: FoldersOf[] } {
  const repos: RepoAcross[] = [];
  const named = (keys: string[], name: string) => {
    let one = repos.find((other) => keys.some((key) => other.keys.includes(key)));
    if (!one) repos.push((one = { key: keys[0]!, keys: [], name, at: [] }));
    one.keys = [...new Set([...one.keys, ...keys])];
  };
  for (const repo of listed) if (!repo.localOnly && !isOnlyThere(repo.key)) named([repo.key], repo.name);
  for (const machine of machines) {
    for (const repo of machine.repos) if (!isOnlyThere(repo.key)) named([repo.key, ...repo.also], repo.name);
  }
  for (const one of repos) {
    one.at = machines.filter((machine) => machine.here).map((machine) => ({
      machine,
      repo: machine.repos.find((repo) => [repo.key, ...repo.also].some((key) => one.keys.includes(key))) ?? null,
    }));
  }
  const folders = machines
    .map((machine) => ({ machine, folders: machine.repos.filter((repo) => isOnlyThere(repo.key)) }))
    .filter((group) => group.folders.length > 0);
  return { repos, folders };
}

const failed = (repo: PlacedRepo | null) => repo?.state === "no-access" || repo?.state === "missing";

/** The repository in a few words: what is wrong first, then what is on its way, else how many machines have it. */
export function acrossSummary({ at }: RepoAcross): RepoState {
  const wrong = at.filter((place) => failed(place.repo));
  if (wrong.length > 1) return { label: `Needs attention on ${wrong.length} machines`, tone: "problem" };
  if (wrong[0]) {
    const { machine, repo } = wrong[0];
    return { label: `${repo?.state === "missing" ? "Not found" : "Couldn’t copy"} on ${midSentence(machine.name)}`, tone: "problem" };
  }
  // One that is off copies nothing now.
  const coming = at.filter((place) => place.repo?.state === "cloning" && place.machine.on);
  if (coming.length > 1) return { label: `Copying to ${coming.length} machines…`, tone: "busy" };
  if (coming[0]) return { label: `Copying to ${midSentence(coming[0].machine.name)}…`, tone: "busy" };
  const ready = at.filter((place) => place.repo && place.repo.state !== "cloning").length;
  if (ready === 0) return { label: "Not copied yet", tone: "ok" };
  if (at.length === 1) return { label: `Ready on ${midSentence(at[0]!.machine.name)}`, tone: "ok" };
  const all = at.length === 2 ? "both" : `all ${at.length}`;
  return { label: `Ready on ${ready === at.length ? all : `${ready} of ${at.length}`} machines`, tone: "ok" };
}

export type PlaceText = {
  text: string;
  /** The person's own folder it is, drawn after the words. */
  path: string | null;
  tone: RepoState["tone"];
  /** What git said, for a tooltip. */
  detail: string | null;
  /** Whether that machine can be asked to copy it again. */
  retry: boolean;
};

/** How a machine has a repository, on its line. `away`: why it can't be asked now ("Off, last seen 2h ago"), or null. */
export function placeText(machine: RepoMachine, repo: PlacedRepo | null, away: string | null): PlaceText {
  const line = (text: string, over: Partial<PlaceText> = {}): PlaceText => ({ text, path: null, tone: "ok", detail: null, retry: false, ...over });
  if (!repo) {
    return line(away ? `${away}. It gets a copy when it’s back.` : "Not copied yet");
  }
  const after = away ? ` ${away}.` : "";
  const said = problemText(repo);
  if (failed(repo)) {
    return line((said ?? "Crew couldn’t copy it.") + after, { tone: "problem", detail: problemDetail(repo), retry: !away && machine.envId !== null && isCopy(repo) });
  }
  if (repo.state === "cloning") return away ? line(`${away}. Its copy hadn’t finished.`) : line("Copying…", { tone: "busy" });
  if (said) return line(said + after);
  if (isCopy(repo)) return line(away ? `Copied by Crew. ${away}` : "Copied by Crew");
  return line(away ? `${away}. Your folder,` : "Your folder,", { path: repo.path });
}

/** The machine that is asked to take it out for all of them, one that is on: this Mac first, and one that `has` it before any. */
export function removesOn(machines: RepoMachine[], has: (machine: RepoMachine) => boolean): string | undefined {
  const on = machines.filter((machine) => machine.on && machine.envId !== null).sort((a, b) => Number(b.local) - Number(a.local));
  return (on.find(has) ?? on[0])?.envId ?? undefined;
}

/** How many of them something is wrong with, on any machine. */
export function troubledIn({ repos, folders }: ReturnType<typeof acrossMachines>): number {
  return repos.filter((repo) => acrossSummary(repo).tone === "problem").length + folders.flatMap((group) => group.folders).filter(failed).length;
}
