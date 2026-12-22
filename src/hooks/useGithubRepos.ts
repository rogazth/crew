// The person's GitHub repositories, as a list to pick from: theirs and their organizations' through their own
// GitHub CLI, the last answer drawn at once while it is asked again, and GitHub's search for what those don't have.
import { useEffect, useState } from "react";
import * as api from "../lib/api";
import type { GithubRepo, GithubRepos } from "../lib/protocol";
import { asksGithub, besides, isAddress, matching } from "../lib/repoFinder";

/** What the last open found, per machine: drawn at once the next time, while it is asked again. */
const known = new Map<string, GithubRepos>();

const plain = (failure: unknown) => String(failure instanceof Error ? failure.message : failure).replace(/^Error:\s*/, "");

/**
 * `workspaceId`, the workspace whose machine is asked; none for one being made, on `envId` or this Mac. `open`:
 * whether the list is on screen, for `query` to be searched on GitHub too. `read` asks for the list.
 */
export function useGithubRepos({
  workspaceId,
  envId,
  open,
  query,
}: {
  workspaceId?: string | undefined;
  envId?: string | undefined;
  open: boolean;
  query: string;
}) {
  const machine = workspaceId ?? `env:${envId ?? ""}`;
  const [github, setGithub] = useState<GithubRepos | null>(() => known.get(machine) ?? null);
  const [reading, setReading] = useState(false);
  const [found, setFound] = useState<{ query: string; repos: GithubRepo[] | null; error: string | null } | null>(null);

  async function read(refresh: boolean) {
    setReading(true);
    try {
      const answer = await api.githubRepos(workspaceId, refresh, envId);
      known.set(machine, answer);
      setGithub(answer);
    } catch {
      // A machine whose Crew doesn't know GitHub yet: the field takes an address, as it did.
      setGithub(null);
    } finally {
      setReading(false);
    }
  }

  const ready = github?.status.state === "ready";
  const needle = query.trim();
  const own = ready ? matching(github.repos, needle) : [];
  const asking = ready && asksGithub(needle, own.length, github.truncated.length > 0);

  // GitHub is asked a beat after the typing stops, for what the person's own list doesn't have.
  useEffect(() => {
    if (!open || !asking) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setFound({ query: needle, repos: null, error: null });
      api.githubSearch(needle, workspaceId, envId).then(
        (repos) => !cancelled && setFound({ query: needle, repos, error: null }),
        (error) => !cancelled && setFound({ query: needle, repos: [], error: plain(error) }),
      );
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, asking, needle, workspaceId, envId]);

  return {
    github,
    ready,
    reading,
    read,
    own,
    /** What GitHub's search adds to `own`. */
    more: asking && found?.query === needle ? besides(found.repos ?? [], own) : [],
    searching: asking && (found?.query !== needle || found.repos === null),
    searchError: ready && found?.query === needle ? found.error : null,
    // Signed out or without GitHub CLI, whatever is typed is an address to try; not while the first answer is awaited.
    address: needle && (isAddress(needle) || (!ready && !(reading && !github))) ? needle : null,
  };
}
