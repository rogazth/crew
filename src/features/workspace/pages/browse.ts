import { create } from "zustand";
import { client } from "../../../lib/client";
import { LOCAL } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { aim, plain } from "../../../lib/folders";
import type { DirListing } from "../../../lib/protocol";
import { homeOn } from "../../../state/machines";

export type Browse = {
  /** The machine whose folders they are. */
  envId: string;
  /** The folder it is in, which a path typed over it leaves for as long as it is there. */
  folder: string;
  query: string;
  /** The folder last asked for. */
  asked: string | null;
  /** Whether it answered. Until then what is seen is of the one before, and nothing in it can be picked. */
  ready: boolean;
  /** It takes long enough to say so. */
  slow: boolean;
  /** What is in the last one that answered, and what is looked for there. */
  listing: DirListing | null;
  find: string;
  /** Why what is in it can't be seen. */
  failure: string | null;
};

const NOWHERE = { folder: "~", query: "", asked: null, ready: false, slow: false, listing: null, find: "", failure: null };

/** A machine's folders. It opens where it was left. */
export const useBrowse = create<Browse>()(() => ({ envId: LOCAL, ...NOWHERE }));

const { getState: get, setState: set } = useBrowse;

/** How long a folder takes before it is said that it is being read. */
const SLOW_MS = 400;

/** Which question is the last one: what answers an earlier one is not heard, however late it comes. */
let turn = 0;

async function look() {
  const { envId } = get();
  const home = homeOn(envId);
  const aimed = () => aim(get().folder, get().query, home);
  const { folder, find } = aimed();
  if (folder === get().asked) return void (get().ready && set({ find }));
  const mine = ++turn;
  // Back in the one that is on screen: it is read again behind what is there.
  const here = get().listing?.path === folder;
  set({ asked: folder, ready: here, slow: false, ...(here && { find }) });
  const late = setTimeout(() => mine === turn && set({ slow: !here }), SLOW_MS);
  try {
    const answer = await client.request<DirListing>("dir_list", { path: folder }, envId);
    if (mine !== turn) return;
    // An older crewd says the path as it was asked.
    const listing = { ...answer, path: plain(answer.path, home) };
    set({ listing, failure: null, ...(!get().query && { folder: listing.path, asked: listing.path }) });
  } catch (error) {
    if (mine !== turn) return;
    set({ listing: null, failure: why(error, folder) });
  } finally {
    clearTimeout(late);
    if (mine === turn) set({ ready: true, slow: false, find: aimed().find });
  }
}

/** By the system's own number, the same words from every crewd. */
function why(error: unknown, folder: string): string {
  const number = /os error (\d+)\)/.exec(String(error))?.[1] ?? "";
  if (number === "20") return `${folder} is a file, not a folder`;
  // There is none, its name is too long to be one, or it is a link that goes round.
  if (["2", "36", "40", "62", "63"].includes(number)) return `There is no folder at ${folder}`;
  if (["1", "13"].includes(number)) return `You don’t have permission to open ${folder}`;
  return failureText(error);
}

export function goTo(folder: string) {
  set({ folder, query: "" });
  void look();
}

export function typeInFolders(query: string) {
  set({ query });
  void look();
}

/** The folder one is in, on screen: one typed is only there once the machine says so. `known`: the machine answered for it. */
export function folderHere({ folder, query, ready, listing, envId }: Browse, asked: string, home: string | null): { here: string; known: boolean } {
  // Until it is opened it holds another machine's.
  const read = envId === asked ? listing : null;
  return { here: read && (ready || query) ? read.path : plain(folder, home), known: read !== null };
}

/** What is in it may have changed since, and it may be gone: the home never is. */
export async function openFolders(envId: string) {
  if (envId !== get().envId) set({ envId, ...NOWHERE });
  set({ query: "", asked: null });
  await look();
  if (get().envId === envId && get().ready && get().failure && !get().query) goTo("~");
}
