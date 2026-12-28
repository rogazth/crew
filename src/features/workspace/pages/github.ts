import { create } from "zustand";
import { client } from "../../../lib/client";
import { LOCAL } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import type { GithubRepo, GithubRepos } from "../../../lib/protocol";
import { addressIn, asksGithub, besides, isAddress, matching } from "../../../lib/repoFinder";

/** How long the typing rests before GitHub is searched. */
const REST_MS = 300;

export type Github = {
  /** The machine whose GitHub CLI lists them. */
  envId: string;
  query: string;
  /** The person's own repositories, as last heard: drawn at once the next time, while they are asked for again. */
  answer: GithubRepos | null;
  reading: boolean;
  failure: string | null;
  /** Its crewd is from before it could list them, connected or not. */
  old: boolean;
  /** What GitHub's search found for `query`; no `repos` while it looks. */
  found: { query: string; repos: GithubRepo[] | null; failure: string | null } | null;
};

export const useGithub = create<Github>()(() => ({ envId: LOCAL, query: "", answer: null, reading: false, failure: null, old: false, found: null }));

const { getState: get, setState: set } = useGithub;

/** By machine: what each last answered. */
const known = new Map<string, GithubRepos>();

/** What there is to pick from. `others`: there are repositories of other accounts to look among. */
export function githubView({ query, answer, reading, found }: Github, others = false) {
  const needle = query.trim();
  const ready = answer?.status.state === "ready";
  // With no list to search, what is typed is an address to try; not while the list may still come.
  if (needle && (isAddress(needle) || (!ready && !others && !(reading && !answer)))) return { ready, link: addressIn(needle), own: [], more: [], asks: false, searching: false };
  const own = ready ? matching(answer.repos, needle) : [];
  const asks = ready && asksGithub(needle, own.length, answer.truncated.length > 0);
  const heard = asks && found?.query === needle ? found.repos : null;
  return { ready, link: null, own, more: besides(heard ?? [], own), asks, searching: asks && !heard };
}

export async function readGithub(refresh: boolean) {
  const { envId, reading } = get();
  if (reading) return;
  set({ reading: true });
  const heard = await client.request<GithubRepos>("github_repos", { refresh }, envId).then(
    (answer) => ({ answer, failure: null, old: false }),
    (error: unknown) => ({ failure: failureText(error), old: /Unknown method/.test(String(error)) }),
  );
  if ("answer" in heard) known.set(envId, heard.answer);
  // Another machine is asked now.
  if (get().envId !== envId) return;
  set({ ...heard, reading: false });
  search();
}

/** The list of an account that was just connected. Whether it came. */
export async function landGithub(): Promise<boolean> {
  // One asked for before it was says nothing of it.
  if (get().reading)
    await new Promise<void>((resolve) => {
      const stop = useGithub.subscribe(({ reading }) => {
        if (reading) return;
        stop();
        resolve();
      });
    });
  await readGithub(true);
  return get().answer?.status.state === "ready";
}

export function openGithub(envId: string) {
  if (envId !== get().envId) set({ envId, answer: known.get(envId) ?? null, reading: false, failure: null, old: false });
  set({ query: "", found: null });
  void readGithub(get().answer !== null);
}

export function typeInGithub(query: string) {
  set({ query });
  search();
}

let resting: ReturnType<typeof setTimeout> | undefined;

/** GitHub is asked a beat after the typing stops, for what the person's own list doesn't have. */
function search() {
  clearTimeout(resting);
  const { envId } = get();
  const query = get().query.trim();
  if (!githubView(get()).asks || get().found?.query === query) return;
  const hear = (repos: GithubRepo[], failure: string | null) => {
    if (get().envId === envId && get().found?.query === query) set({ found: { query, repos, failure } });
  };
  resting = setTimeout(() => {
    set({ found: { query, repos: null, failure: null } });
    client.request<GithubRepo[]>("github_search", { query }, envId).then(
      (repos) => hear(repos, null),
      (error: unknown) => hear([], failureText(error)),
    );
  }, REST_MS);
}
