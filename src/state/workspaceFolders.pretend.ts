import { create as store } from "zustand";
import type { RepoSource } from "../lib/protocol";
import { persist } from "./persist";
import type { HeldFolder } from "./workspaceFolders";

/**
 * Acted out: what a workspace works with on a machine whose crewd gives it one folder and no more, and on any the repositories of an account that is acted out too
 * (gitAccounts.pretend.ts). What is added is kept by this window alone, under one
 * key of localStorage: nothing is copied or linked there, and what is taken out stays as it was. Only `workspaceFolders.ts` asks for it.
 */
type Held = { added: Record<string, HeldFolder[]>; gone: Record<string, string[]> };
const useActed = /*#__PURE__*/ (() => store<Held>()(persist((): Held => ({ added: {}, gone: {} }), { name: "crew:acted-folders" })))();

/** How long a copy takes. */
const COPY_MS = 1500;

export const hear = (listener: () => void) => useActed.subscribe(listener);

export function foldersWith(workspaceId: string, real: readonly HeldFolder[]): HeldFolder[] {
  const { added, gone } = useActed.getState();
  return [...real.filter(({ key }) => !gone[workspaceId]?.includes(key)), ...(added[workspaceId] ?? [])];
}

export const holds = (workspaceId: string, key: string): boolean => useActed.getState().added[workspaceId]?.some((one) => one.key === key) ?? false;

const change = (workspaceId: string, to: (list: HeldFolder[]) => HeldFolder[]) => useActed.setState(({ added }) => ({ added: { ...added, [workspaceId]: to(added[workspaceId] ?? []) } }));

export function add(workspaceId: string, source: RepoSource, drawn: HeldFolder, held: readonly HeldFolder[]) {
  if (held.some(({ key }) => key === drawn.key)) throw new Error(`“${drawn.name}” is in this workspace already`);
  // One of the machine's own, back again.
  useActed.setState(({ gone }) => ({ gone: { ...gone, [workspaceId]: (gone[workspaceId] ?? []).filter((key) => key !== drawn.key) } }));
  if (foldersWith(workspaceId, held).some(({ key }) => key === drawn.key)) return;
  // Kept as it ends, so a window that is closed meanwhile does not find it half way.
  change(workspaceId, (list) => [...list, drawn]);
  if (!source.url) return;
  const say = (to: Partial<HeldFolder>) => change(workspaceId, (list) => list.map((one) => (one.key === drawn.key ? { ...one, ...to } : one)));
  say({ busy: true, fact: "Copying" });
  setTimeout(() => say({ busy: false, fact: drawn.fact }), COPY_MS);
}

export function remove(workspaceId: string, key: string) {
  const { added } = useActed.getState();
  if (added[workspaceId]?.some((one) => one.key === key)) return change(workspaceId, (list) => list.filter((one) => one.key !== key));
  useActed.setState(({ gone }) => ({ gone: { ...gone, [workspaceId]: [...(gone[workspaceId] ?? []), key] } }));
}
