import { create } from "zustand";
import { persist } from "./persist";
import type { Choice } from "../lib/models";

/** A session nothing was said in, that this window made: where it works and what it runs with. */
export type Unsaid = {
  workspaceId: string;
  envId: string;
  /** The folder it works in; null is the workspace's own. */
  worktree: string | null;
  choice: Choice;
  /** Nobody picked that: it is what a new one starts with. */
  guess: boolean;
  /** Its machine has it. Until then its id is only this window's. */
  made: boolean;
  /** Nobody wrote in it, so no machine was asked for it. */
  waits?: boolean;
  /** Its tab was closed with something written in it: the lists have it, as any other. */
  listed: boolean;
};

/** By session. One is here until something is said in it. Kept in this window: crewd deletes the empty ones as it starts, and then they are made again. */
export const useUnsaid = create<Record<string, Unsaid>>()(persist(() => ({}), { name: "crew:unsaid", version: 1 }));

export const unsaidNow = (id: string): Unsaid | undefined => useUnsaid.getState()[id];

export function keepUnsaid(id: string, unsaid: Unsaid) {
  useUnsaid.setState({ [id]: unsaid });
}

export function changeUnsaid(id: string, change: Partial<Unsaid>) {
  const held = unsaidNow(id);
  if (held) keepUnsaid(id, { ...held, ...change });
}

/** Something was said in it, or it is no more. */
export function forgetUnsaid(id: string) {
  const { [id]: held, ...rest } = useUnsaid.getState();
  if (held) useUnsaid.setState(rest, true);
}

/** Only its own tab shows it. */
export const isHidden = (id: string): boolean => unsaidNow(id)?.listed === false;

/** Those being made, by machine, workspace and name: crewd says it made one before it answers who asked. */
const awaited = new Map<string, number>();
const keyOf = (workspaceId: string, envId: string, name: string) => `${envId}\0${workspaceId}\0${name}`;
export const isAwaited = (workspaceId: string, envId: string, name: string): boolean => awaited.has(keyOf(workspaceId, envId, name));

/** One is being made until the answer is called. */
export function awaitOne(workspaceId: string, envId: string, name: string): () => void {
  const key = keyOf(workspaceId, envId, name);
  awaited.set(key, (awaited.get(key) ?? 0) + 1);
  return () => {
    const left = awaited.get(key)! - 1;
    if (left > 0) awaited.set(key, left);
    else awaited.delete(key);
  };
}
