// What the new-workspace dialog decides before it asks crewd for anything:
// whether its name will do, which source is already in the list, and how a
// repository reads to someone who never typed `git clone`.
import type { RepoInspected, RepoSource, WorkspaceRepo } from "./protocol";

/** A repository picked in the dialog, not made yet: what was given and what crewd said it is. */
export type Draft = { source: RepoSource; found: RepoInspected };

/** Why the name step cannot go on, or null. */
export function nameProblem(name: string): string | null {
  return name.trim() ? null : "Give the workspace a name";
}

/**
 * The list with `draft` at its end, or why it is not added: the same
 * repository twice (by its key, whatever the address's spelling), or the
 * same folder twice.
 */
export function addDraft(list: Draft[], draft: Draft): { list: Draft[] } | { problem: string } {
  const twin = list.find((other) => sameRepo(other, draft));
  if (twin) return { problem: `Already added as “${twin.found.name}”` };
  return { list: [...list, draft] };
}

function sameRepo(a: Draft, b: Draft): boolean {
  if (a.found.key && a.found.key === b.found.key) return true;
  const path = (draft: Draft) => draft.source.path?.replace(/\/+$/, "");
  return Boolean(path(a)) && path(a) === path(b);
}

/**
 * The line under a repository's name: where it comes from, in words (`lead`),
 * and for a folder the folder it is (`path`), drawn apart so its end shows
 * when it doesn't fit.
 */
export type Detail = { lead: string; path: string | null };

/** Whether it is a copy in the workspace's folder: cloned from an address, or copied from a folder by an earlier Crew. */
export function isCopy(repo: Pick<WorkspaceRepo, "origin">): boolean {
  return repo.origin === "cloned" || repo.origin === "imported";
}

export function repoDetail(repo: WorkspaceRepo): Detail {
  if (repo.origin === "cloned") return repo.url ? { lead: copiedFrom(repo.url), path: null } : { lead: "Copied into", path: repo.path };
  if (repo.origin === "imported") return repo.url ? { lead: "Copied from", path: repo.url } : { lead: "Copied into", path: repo.path };
  return { lead: repo.state === "missing" ? "Was in" : "Stays in", path: repo.path };
}

const HOSTS: Record<string, string> = {
  "github.com": "GitHub",
  "gitlab.com": "GitLab",
  "bitbucket.org": "Bitbucket",
  "codeberg.org": "Codeberg",
  "dev.azure.com": "Azure DevOps",
};

/** "From GitHub, acme", or "Copied from a folder on this Mac": what tells two `shop`s apart. */
export function copiedFrom(url: string): string {
  const address = addressOf(url);
  if (/^file:/i.test(url.trim()) || address.startsWith("/") || address.startsWith("~")) return "Copied from a folder on this Mac";
  const [host = "", ...rest] = address.split("/");
  const site = HOSTS[host.toLowerCase()] ?? host.replace(/:\d+$/, "");
  const owner = rest.length > 1 ? rest[0] : null;
  return owner ? `From ${site}, ${owner}` : `From ${site}`;
}

/** An address without what nobody reads: `https://`, `git@`, a trailing `.git`. */
export function addressOf(url: string): string {
  return url
    .trim()
    .replace(/^[a-z+]+:\/\/(?:[^@/]*@)?/i, "")
    .replace(/^[^@/]+@([^:/]+):/, "$1/")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
}

/** A `missing` copy's `error` when its folder came back holding another repository (crew-core's placement.rs). */
export const OTHER_REPOSITORY = "other-repository";

/** A `no-access` copy's `error` when Crew stopped it because it stopped moving (crew-core's placement.rs). */
export const STALLED = "stalled";

/** A copy's `error` when Crew closed before it finished (crew-core's placement.rs, `INTERRUPTED`). */
export const INTERRUPTED = "The copy was interrupted";

export type RepoState = { label: string; tone: "ok" | "busy" | "problem" };

/** Its state in a word or two, and what colour it is said in. */
export function stateOf(repo: WorkspaceRepo): RepoState {
  switch (repo.state) {
    case "ready":
      return { label: isCopy(repo) ? "Ready" : "Linked", tone: "ok" };
    case "cloning":
      return { label: "Copying…", tone: "busy" };
    case "missing":
      return repo.error === OTHER_REPOSITORY ? { label: "Folder changed", tone: "problem" } : { label: "Folder not found", tone: "problem" };
    case "overlap":
      return { label: "Not linked", tone: "ok" };
    default:
      return { label: "Couldn’t copy", tone: "problem" };
  }
}

/** What the X on a repo's row does to its folder, as crewd does it: a linked folder and a finished copy stay; only a copy that never finished is deleted. */
export function removeHint(repo: WorkspaceRepo): string {
  if (!isCopy(repo) || repo.state === "ready") return "Take it out of this workspace. Its files stay where they are.";
  return "Take it out of this workspace. If its copy never finished, Crew deletes what it started.";
}

/** What crewd said went wrong, for a person, in plain words; what git said, if anything, is `problemDetail`'s. */
export function problemText(repo: Pick<WorkspaceRepo, "state" | "error" | "origin">): string | null {
  if (repo.state === "missing" && repo.error === OTHER_REPOSITORY)
    return isCopy(repo)
      ? "Another repository is in its folder now. Move that one out, then copy this one again."
      : // Only a machine with an older Crew says it of a linked folder.
        "Its folder has another repository now. Take it out of this workspace, then link the folder again.";
  if (repo.state === "missing")
    return isCopy(repo)
      ? "Its files were moved or deleted. Copy it again, or take it out of this workspace."
      : "Its folder can’t be found. Connect its disk, or put it back where it was.";
  if (repo.state === "overlap")
    return repo.error === "inside"
      ? "It’s already inside this workspace’s folder, so there’s nothing to link."
      : "This workspace’s folder is inside it, so there’s no link. Chats know where it is.";
  if (repo.state === "ready")
    return repo.error === "kept-credentials" ? "The sign-in from its address is still saved in its copy. Crew couldn’t remove it." : null;
  if (repo.state !== "no-access") return null;
  const error = repo.error ?? "";
  if (error === INTERRUPTED || /interrupted/i.test(error)) return "Crew closed before the copy finished.";
  if (repo.origin === "imported") return folderProblem(error) ?? "Crew couldn’t copy the folder. Try again.";
  if (error === STALLED) return "The copy stopped moving for a few minutes, so Crew ended it. Check your internet connection and try again.";
  if (/could not read Username|Authentication failed|Permission denied|Host key verification failed|terminal prompts disabled|access denied|not found/i.test(error))
    return "Crew couldn’t open it. Check the address, and that you have access to it.";
  if (/Could not resolve host|unable to access|timed out|Connection refused/i.test(error))
    return "Crew couldn’t reach it. Check the address and your internet connection.";
  return "Crew couldn’t copy it. Check the address and try again.";
}

/** A folder's copy that failed, in plain words, when its reason is one Crew knows. */
function folderProblem(error: string): string | null {
  if (/isn’t there anymore/.test(error)) return "The folder it comes from isn’t there anymore. Put it back, then try again.";
  if (/^Something else is already in/.test(error)) return "Something else has its name in the workspace’s folder. Move it, then try again.";
  if (/^This repository was downloaded only in part/.test(error))
    return "Part of it was never downloaded, and Crew couldn’t get the rest. Check your internet connection and try again, or add it by its address.";
  if (/^This folder keeps its history in another one/.test(error))
    return "Nothing in it has been committed yet, and its history is in another folder. Commit something in it, then try again.";
  if (/No space left/i.test(error)) return "There isn’t enough space on the disk for the copy.";
  if (/Permission denied|Operation not permitted/i.test(error)) return "Crew can’t read some of its files.";
  return null;
}

/** What git said about a copy that failed for a reason `problemText` has no plain words for: its tooltip. */
export function problemDetail(repo: Pick<WorkspaceRepo, "state" | "error">): string | null {
  if (repo.state !== "no-access" || !repo.error || repo.error === STALLED || /interrupted/i.test(repo.error)) return null;
  return headline(repo.error) || null;
}

/** Git's reason, without the advice paragraph it adds after it. */
function headline(error: string): string {
  const lines = error.split("\n").map((line) => line.trim()).filter(Boolean);
  const fatal = lines.find((line) => /^(fatal|error):/i.test(line));
  return (fatal ?? lines[0] ?? "").replace(/^(fatal|error):\s*/i, "");
}
