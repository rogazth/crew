import { create } from "zustand";
import { typeInGithub, useGithub } from "./github";

/** What opens over the list of repositories: the accounts, GitHub's tool to install, or a git of one's own to connect. */
export type Inside = "accounts" | "tool" | "another";

/** What each is called. */
export const INSIDE: Record<Inside, string> = { accounts: "Accounts", tool: "GitHub", another: "Another server" };

/** The way there, from the list. `back`: the last step was out of one. */
export const useInside = create<{ path: Inside[]; back: boolean }>()(() => ({ path: [], back: false }));

const { getState: get, setState: set } = useInside;

export const goInto = (at: Inside) => set({ path: [...get().path, at], back: false });
/** To the list, whatever is open over it. */
export const goToList = () => void (get().path.length > 0 && set({ path: [], back: true }));
/** As it opens, or is gone. */
export const startAtList = () => set({ path: [], back: false });

/** One step out. Whether there was one. */
export function stepOut(): boolean {
  const { path } = get();
  if (path.length > 0) set({ path: path.slice(0, -1), back: true });
  return path.length > 0;
}

/** What Escape does first: it empties the search, and then goes a step out. Whether there was anything to do. */
export function escapeInside(): boolean {
  if (get().path.length > 0) return stepOut();
  if (!useGithub.getState().query) return false;
  typeInGithub("");
  return true;
}
