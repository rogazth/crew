// What several machines share of their workspaces, as the window asks for it: agents' requests answered on Central
// whichever machine the agent runs on, the changes agents made and their undo, and joining two workspaces that are
// one. Central is the only one that changes any of it, so each call names its machine.
import * as api from "./api";
import { isOff } from "./envText";
import { centralOf, envOf, linkOf, LOCAL, machineOfSession, request, sharedEnvOf, sharedList } from "./client/registry";
import type { BlockConfirm, CentralJoinGain, CentralJoinPair, CentralWorkspacesMerge, ConfirmState, WorkspaceChange } from "./protocol";
import type { Workspace } from "./types";

/** Whether what is asked is about the workspace every machine shares, and not the agent's own. */
const isShared = (confirm: BlockConfirm) => confirm.kind.startsWith("workspace");

/** Central, when the window knows it can't be asked now: its name. */
export function centralOff(envId: string): string | null {
  const keeper = centralOf(envId);
  if (!keeper || keeper === LOCAL) return null;
  const link = linkOf(keeper);
  return link && isOff(link) ? link.name : null;
}

/**
 * The person's answer to a card. One about a workspace is Central's to make
 * when the agent runs on another machine; a no needs nothing changed, so with
 * Central off that machine takes it.
 */
export async function answerCard(sessionId: string, confirm: BlockConfirm, apply: boolean): Promise<ConfirmState> {
  const env = machineOfSession(sessionId) ?? LOCAL;
  const keeper = centralOf(env);
  if (keeper && keeper !== env && isShared(confirm)) {
    const off = centralOff(env);
    if (!off) return request("central_proposal_decide", { id: confirm.id, approve: apply }, keeper);
    if (apply) throw new Error(`${off} is off, and it keeps what your machines share. Turn it on to approve this.`);
  }
  return api.confirmAnswer({ sessionId, confirmId: confirm.id, apply });
}

/** What agents changed of a workspace, latest first. */
export const agentChanges = (workspaceId: string): Promise<WorkspaceChange[]> =>
  request("central_registry_log", { workspaceId }, sharedEnvOf(workspaceId));

export const undoChange = (workspaceId: string, id: number): Promise<void> =>
  request("central_registry_undo", { id }, sharedEnvOf(workspaceId));

/** Who agents' changes of the workspace have to be asked of, when it is off: its name. */
export const changesOff = (workspaceId: string): string | null => centralOff(envOf(workspaceId));

/* ── Joining ──────────────────────────────────────────────────────────── */

const central = () => centralOf(LOCAL) ?? LOCAL;

/** Whether this Mac can join workspaces: it shares its list with other machines. */
export const canJoin = () => sharedList() !== null;

export const joinSuggestions = (): Promise<CentralJoinPair[]> =>
  canJoin() ? request("central_join_suggestions", {}, central()) : Promise.resolve([]);

export const dismissJoin = (pair: CentralJoinPair): Promise<void> => request("central_join_dismiss", pair, central());

/** The accounts on in only one of the two. */
export const joinGains = (pair: CentralJoinPair): Promise<CentralJoinGain[]> => request("central_join_preview", pair, central());

export const joinWorkspaces = (choice: CentralWorkspacesMerge): Promise<void> => request("central_workspaces_merge", choice, central());

const sameName = (a: Workspace, b: Workspace) => a.id !== b.id && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

/** One of the two being joined, said in few words: with one name for both, only the machine tells them apart. */
export function whichOf(workspace: Workspace, other: Workspace, machines: (workspaceId: string) => string[]): string {
  const on = sameName(workspace, other) ? machines(workspace.id) : [];
  return on.length > 0 ? `the one on ${on.join(", ")}` : workspace.name;
}

/**
 * A workspace's name among others: two to join are often called the same, and
 * then the machines that have it tell them apart.
 */
export function nameAmong(workspace: Workspace, others: Workspace[], machines: (workspaceId: string) => string[]): string {
  const on = others.some((other) => sameName(workspace, other)) ? machines(workspace.id) : [];
  return on.length > 0 ? `${workspace.name} on ${on.join(", ")}` : workspace.name;
}
