import { create as store } from "zustand";
import { persist } from "./persist";

/**
 * Acted out: a workspace put on a machine that shares no list with it, or taken off one that is then left with none for real. Kept by this window alone,
 * under one key of localStorage: that machine is told nothing, and nothing on it stops. Only `workspaceMachines.ts` asks for it.
 */
type Word = { on: boolean; /** When it was said. */ at: number };
type Held = { words: Record<string, Record<string, Word>> };
const useActed = /*#__PURE__*/ (() => store<Held>()(persist((): Held => ({ words: {} }), { name: "crew:acted-machines" })))();

/** How long one is being set up. */
const SETUP_MS = 1800;

export const hear = (listener: () => void) => useActed.subscribe(listener);
export const wordOf = (workspaceId: string, id: string): boolean | null => useActed.getState().words[workspaceId]?.[id]?.on ?? null;
export const isSettingUp = (workspaceId: string, id: string): boolean => Date.now() - (useActed.getState().words[workspaceId]?.[id]?.at ?? 0) < SETUP_MS;

export function say(workspaceId: string, id: string, on: boolean) {
  const put = () => useActed.setState(({ words }) => ({ words: { ...words, [workspaceId]: { ...words[workspaceId], [id]: { on, at: words[workspaceId]?.[id]?.on === on ? words[workspaceId][id].at : Date.now() } } } }));
  put();
  // It is heard again once it is done.
  if (on) setTimeout(put, SETUP_MS + 50);
}
