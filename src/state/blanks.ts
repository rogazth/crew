import { create } from "zustand";
import { persist } from "./persist";

/**
 * By workspace, the session its new tab shows while nothing is written in it. It is only this window's, and on no strip: the tab is the
 * middle's new one. With the first letter it is a session like any other, in a tab of its own (newSessions.ts).
 */
export const useBlanks = create<Record<string, string>>()(persist(() => ({}), { name: "crew:new-session", version: 1 }));

export const blankOf = (workspaceId: string): string | undefined => useBlanks.getState()[workspaceId];
export const keepBlank = (workspaceId: string, id: string) => useBlanks.setState({ [workspaceId]: id });
export function forgetBlank(workspaceId: string) {
  const { [workspaceId]: held, ...rest } = useBlanks.getState();
  if (held) useBlanks.setState(rest, true);
}
