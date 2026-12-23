// Where a terminal starts. A workspace its machine has never run has no folder
// there (an empty path): it is made first, as a session's first message makes
// it, instead of the shell opening in the home folder with nobody told.
import type { Workspace } from "./types";

export type FolderAsk = {
  /** The workspace's folder on the terminal's machine, or a worktree in it; empty while it has none. */
  cwd: string;
  /** The machine's name, for why it couldn't be made. */
  machine: string;
  /** Makes the workspace's folder there and returns the workspace as that machine has it. */
  prepare: () => Promise<Workspace>;
};

/** The folder to start in, or an error that says, for a person, why there is none. */
export async function terminalFolder({ cwd, machine, prepare }: FolderAsk): Promise<string> {
  if (cwd) return cwd;
  let why = "";
  try {
    const { path } = await prepare();
    if (path) return path;
  } catch (failure) {
    why = String(failure instanceof Error ? failure.message : failure).replace(/^Error:\s*/, "").replace(/\s*\(os error \d+\)/, "");
  }
  // A Crew from before a machine could get a workspace ready.
  if (why.includes("Unknown method")) throw new Error(`Update Crew on ${machine} to open this workspace there.`);
  const said = why && !/[.!?]$/.test(why) ? `${why}.` : why;
  throw new Error([`Crew couldn’t get this workspace ready on ${machine}.`, said, "Open another terminal to try again."].filter(Boolean).join(" "));
}
