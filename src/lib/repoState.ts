import type { WorkspaceRepo } from "./protocol";

/** How a repository of a workspace is, as crewd says it, for a person. */

/** Whether it is a copy in the workspace's folder: cloned from an address, or copied from a folder by an earlier Crew. */
export function isCopy(repo: Pick<WorkspaceRepo, "origin">): boolean {
  return repo.origin === "cloned" || repo.origin === "imported";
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
    return repo.error === "kept-credentials" ? "The sign-in from its address is still saved in its copy and couldn’t be removed." : null;
  if (repo.state !== "no-access") return null;
  const error = repo.error ?? "";
  if (error === INTERRUPTED || /interrupted/i.test(error)) return "The app closed before the copy finished.";
  if (repo.origin === "imported") return folderProblem(error) ?? "The folder couldn’t be copied. Try again.";
  if (error === STALLED) return "The copy stopped moving for a few minutes and was ended. Check your internet connection and try again.";
  if (/could not read Username|Authentication failed|Permission denied|Host key verification failed|terminal prompts disabled|access denied|not found/i.test(error))
    return "It couldn’t be opened. Check the address, and that you have access to it.";
  if (/Could not resolve host|unable to access|timed out|Connection refused/i.test(error))
    return "It couldn’t be reached. Check the address and your internet connection.";
  return "It couldn’t be copied. Check the address and try again.";
}

/** A folder's copy that failed, in plain words, when its reason is one Crew knows. */
function folderProblem(error: string): string | null {
  if (/isn’t there anymore/.test(error)) return "The folder it comes from isn’t there anymore. Put it back, then try again.";
  if (/^Something else is already in/.test(error)) return "Something else has its name in the workspace’s folder. Move it, then try again.";
  if (/^This repository was downloaded only in part/.test(error))
    return "Part of it was never downloaded, and the rest couldn’t be downloaded. Check your internet connection and try again, or add it by its address.";
  if (/^This folder keeps its history in another one/.test(error))
    return "Nothing in it has been committed yet, and its history is in another folder. Commit something in it, then try again.";
  if (/No space left/i.test(error)) return "There isn’t enough space on the disk for the copy.";
  if (/Permission denied|Operation not permitted/i.test(error)) return "Some of its files can’t be read.";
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
