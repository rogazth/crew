import { create } from "zustand";
import { client } from "../../../lib/client";
import { LOCAL } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { aim } from "../../../lib/folders";
import type { DirListing } from "../../../lib/protocol";

export type Browse = {
  /** The machine whose folders they are. */
  envId: string;
  /** The folder it is in, which a path typed over it leaves for as long as it is there. */
  folder: string;
  query: string;
  /** The folder last asked for, what is in it, or why that can't be seen. */
  asked: string | null;
  listing: DirListing | null;
  failure: string | null;
};

/** A machine's folders. It opens where it was left. */
export const useBrowse = create<Browse>()(() => ({ envId: LOCAL, folder: "~", query: "", asked: null, listing: null, failure: null }));

const { getState: get, setState: set } = useBrowse;

async function look() {
  const { envId } = get();
  const { folder } = aim(get().folder, get().query);
  if (folder === get().asked) return;
  set({ asked: folder });
  try {
    const listing = await client.request<DirListing>("dir_list", { path: folder }, envId);
    if (get().asked === folder && get().envId === envId) set(({ query }) => ({ listing, failure: null, ...(!query && { folder: listing.path }) }));
  } catch (error) {
    if (get().asked !== folder || get().envId !== envId) return;
    const missing = /os error (2|20)\)/.test(String(error));
    set({ listing: null, failure: missing ? `There is no folder at ${folder}` : failureText(error) });
  }
}

export function goTo(folder: string) {
  set({ folder, query: "" });
  void look();
}

export function typeInFolders(query: string) {
  set({ query });
  void look();
}

/** What is in it may have changed since, and it may be gone: the home never is. */
export async function openFolders(envId: string) {
  if (envId !== get().envId) set({ envId, folder: "~", listing: null });
  set({ query: "", asked: null });
  await look();
  if (get().failure && !get().query) goTo("~");
}
