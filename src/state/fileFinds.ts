import { create } from "zustand";
import { client } from "../lib/client";
import { failureText } from "../lib/failure";
import { fileKey } from "../lib/filePlace";
import { LOOSE, type Matching } from "../lib/matching";
import type { FileSearchResult, ProjectFile } from "../lib/protocol";
import type { FileRoot } from "./fileRoots";

/** Every file of a root by its name, as git knows them. By root, and read again each time somebody starts to look. */
export const useNames = create<Record<string, readonly ProjectFile[]>>()(() => ({}));

/** A large folder's names are many megabytes: those of the last few are held, the last one read at the end. */
const HELD = 3;
const recent: string[] = [];

function hold(key: string) {
  const at = recent.indexOf(key);
  if (at >= 0) recent.splice(at, 1);
  recent.push(key);
  if (recent.length <= HELD) return;
  const gone = recent.shift()!;
  useNames.setState(({ [gone]: _, ...rest }) => rest, true);
}

export async function readNames(root: FileRoot) {
  if (!root.path) return;
  const key = fileKey(root);
  hold(key);
  const names = await client.request<ProjectFile[]>("list_project_files", { cwd: root.path }, root.envId).catch(() => null);
  const held = useNames.getState()[key];
  // Another three may have been asked for while this one was on its way.
  if (!recent.includes(key) || !names || (held?.length === names.length && held.every(({ path }, at) => path === names[at]!.path))) return;
  useNames.setState({ [key]: names });
}

export type Found = { query: string; root: string; matching: Matching; result: FileSearchResult | null; problem: string | null };

/** Who looks: one for each field that searches, as `search <workspace>`. The same folder may have several. */
type Asker = string;
/** Told apart from the fields of other windows: crewd gives up a folder's search only for the next one of the same asker. */
const WINDOW = Math.random().toString(36).slice(2);
/** What each asked for last. */
const latest = new Map<Asker, object>();
/** The search that runs in each folder. */
const running = new Map<string, { asker: Asker; over: Promise<unknown> }>();

/**
 * A crewd from before it was told who asks gives a folder's search up for any other, also another window's: it is asked for again, not for ever,
 * after a wait that grows and that two windows are unlikely to share.
 */
const AGAIN_MS = 150;
const TIMES = 8;

/** What is written in the files of a root. Null when a newer search of the same asker took its place. */
export async function findInFiles(root: FileRoot, query: string, matching: Matching = LOOSE, asker: Asker = "files"): Promise<Found | null> {
  const key = fileKey(root);
  const found = { query, root: key, matching };
  const mine = {};
  latest.set(asker, mine);
  const live = () => latest.get(asker) === mine;
  for (let time = 0; time < TIMES; time++) {
    // An older crewd gives up a folder's search for the next one there, which is right while one person types, and not for two who look at once.
    for (let other = running.get(key); other && other.asker !== asker; other = running.get(key)) await other.over;
    if (!live()) return null;
    const over = client.request<FileSearchResult>("search_files", { cwd: root.path, query, ...matching, asker: `${WINDOW} ${asker}` }, root.envId).then(
      (result) => ({ ...found, result, problem: null }),
      (failure: unknown) => ({ ...found, result: null, problem: failureText(failure) }),
    );
    const now = { asker, over };
    running.set(key, now);
    const answer = await over;
    if (running.get(key) === now) running.delete(key);
    if (!live()) return null;
    if (!answer.result?.cancelled) return answer;
    if (time < TIMES - 1) await new Promise((done) => setTimeout(done, AGAIN_MS * (time + 1) * (0.5 + Math.random())));
  }
  return { ...found, result: null, problem: "Could not look in the files" };
}
