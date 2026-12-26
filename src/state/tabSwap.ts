import { useTabs, type Sides, type Strip, type Tab } from "./tabs";

/** The sessions that have a tab, on either side of any workspace. */
export const openIn = (strips: Record<string, Sides>): Set<string> =>
  new Set(Object.values(strips).flatMap(({ middle, right }) => [...middle.tabs, ...right.tabs].flatMap((tab) => (tab.kind === "session" ? tab.sessionId : []))));

export const isOpen = (sessionId: string): boolean => openIn(useTabs.getState().strips).has(sessionId);

const has = ({ middle, right }: Sides, key: string) => [...middle.tabs, ...right.tabs].some((tab) => tab.key === key);

/** Puts a tab in the place of another, open if that one was. */
export function swapTab(sides: Sides, from: string, to: Tab): Sides {
  if (!has(sides, from)) return sides;
  const key = (held: string) => (held === from ? to.key : held);
  const strip = ({ tabs, active, trail }: Strip): Strip => ({
    tabs: tabs.map((tab) => (tab.key === from ? to : tab)),
    active: key(active),
    ...(trail && { trail: trail.map(key) }),
  });
  return { ...sides, middle: strip(sides.middle), right: strip(sides.right) };
}

/** In every workspace, or in one: some keys are the same in all of them. */
export const swapTabs = (from: string, to: Tab, only?: string) =>
  useTabs.setState(({ strips }) => ({ strips: Object.fromEntries(Object.entries(strips).map(([id, sides]) => [id, only === undefined || only === id ? swapTab(sides, from, to) : sides])) }));
