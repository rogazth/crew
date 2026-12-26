import { opened, sideOf, sidesOf, useTabs, type Strip, type Tab } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** The tabs opened behind each one: the next goes after them. */
const cameFrom = new Map<string, Set<string>>();

/** A strip with a tab brought in and not gone to: after the one it came from, and those that came from it before (`siblings`). */
export function behind<T extends { key: string }>(strip: Strip<T>, tab: T, from: string, siblings: ReadonlySet<string>): Strip<T> {
  let at = strip.tabs.findIndex((held) => held.key === from) + 1 || strip.tabs.length;
  while (siblings.has(strip.tabs[at]?.key ?? "")) at++;
  return { ...strip, tabs: strip.tabs.toSpliced(at, 0, tab) };
}

/** Opens a tab without going to it, beside the one it came from. */
export function openBehind(workspaceId: string, tab: Tab, from: string) {
  const siblings = cameFrom.get(from) ?? new Set();
  useTabs.setState(({ strips }) => {
    const sides = strips[workspaceId];
    const side = sides && sideOf(sides, from);
    return side ? { strips: { ...strips, [workspaceId]: { ...sides, [side]: behind(sides[side], tab, from, siblings) } } } : {};
  });
  cameFrom.set(from, siblings.add(tab.key));
}

const WRITING = "input, textarea, [contenteditable]";

/** Whether the person is writing on the right side of the workspace they look at: in its new tab, say. */
const writesAside = (workspaceId: string) =>
  workspaceId === useWorkspaces.getState().activeId && useTabs.getState().side === "right" && document.activeElement?.matches(WRITING) === true;

/**
 * An agent's tab, on the right side: the last of it. The person stays where they are, with the keys they have, and that side as they left it, open
 * or closed. It shows there only in the place of a new tab, which was nothing yet.
 */
export function openAside(workspaceId: string, tab: Tab) {
  const free = !writesAside(workspaceId);
  useTabs.setState((state) => {
    const sides = sidesOf(state, workspaceId);
    const { right } = sides;
    const shows = free && right.tabs.find(({ key }) => key === right.active)?.kind === "new";
    return { strips: { ...state.strips, [workspaceId]: { ...sides, right: shows ? opened(right, tab) : { ...right, tabs: [...right.tabs, tab] } } } };
  });
}
