import { envOf, homeEnvOf, LOCAL, machineOfSession } from "./client/registry";
import { onMachine } from "./tabs";
import type { Tab } from "./types";

/** A strip's workspace: one worktree's strip is keyed `<workspace>@<path>`. */
export const workspaceOfStrip = (key: string) => key.split("@")[0]!;

/**
 * The machine a tab is on: its session's, the one it was opened on, or the one
 * the workspace is worked on when nothing on screen says another.
 */
export function envOfTab(tab: Tab, strip: string): string {
  if (tab.kind === "session") return machineOfSession(tab.sessionId) ?? homeEnvOf(workspaceOfStrip(strip));
  return tab.machine ?? homeEnvOf(workspaceOfStrip(strip));
}

/**
 * `tab` as opened from `from`, the tab it was asked for in: on that one's
 * machine, or on the workspace's when there is none. `held` are the strip's.
 */
export function placed(tab: Tab, from: Tab | null | undefined, held: readonly Tab[], strip: string): Tab {
  if (tab.kind === "session") return tab;
  const workspace = workspaceOfStrip(strip);
  const env = tab.machine ?? (from ? envOfTab(from, strip) : envOf(workspace));
  // Nothing to tell apart: the tab reads as it always did.
  if (env === LOCAL && homeEnvOf(workspace) === LOCAL) return tab;
  return onMachine(tab, env, held.some((other) => other.id === tab.id && envOfTab(other, strip) === env));
}
