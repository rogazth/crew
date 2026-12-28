import { sidesOf, useTabs, type Sides, type Strip, type Tab, type TabSide } from "./tabs";

/** The sessions that have a tab, on either side of any workspace. */
export const openIn = (strips: Record<string, Sides>): Set<string> =>
  new Set(Object.values(strips).flatMap(({ middle, right }) => [...middle.tabs, ...right.tabs].flatMap((tab) => (tab.kind === "session" ? tab.sessionId : []))));

export const isOpen = (sessionId: string): boolean => openIn(useTabs.getState().strips).has(sessionId);

const has = ({ middle, right }: Sides, key: string) => [...middle.tabs, ...right.tabs].some((tab) => tab.key === key);

/** Puts a tab in the place of another, open if that one was, and in the way back to it if it was closed. `at`: only on that side, since each may have a new tab. */
export function swapTab(sides: Sides, from: string, to: Tab, at?: TabSide): Sides {
  const closed = sides.reopen?.some(({ tab }) => tab.key === from);
  if (!has(sides, from) && !closed) return sides;
  const key = (held: string) => (held === from ? to.key : held);
  const strip = ({ tabs, active, trail }: Strip): Strip => ({
    tabs: tabs.map((tab) => (tab.key === from ? to : tab)),
    active: key(active),
    ...(trail && { trail: trail.map(key) }),
  });
  return {
    ...sides,
    middle: at === "right" ? sides.middle : strip(sides.middle),
    right: at === "middle" ? sides.right : strip(sides.right),
    ...(closed && { reopen: sides.reopen!.map((one) => (one.tab.key === from ? { ...one, tab: to } : one)) }),
  };
}

/** In every workspace, or in one: some keys are the same in all of them, and are there before anything was opened in it. */
export const swapTabs = (from: string, to: Tab, only?: string, at?: TabSide) =>
  useTabs.setState((state) => {
    const { strips } = state;
    if (only !== undefined) return { strips: { ...strips, [only]: swapTab(sidesOf(state, only), from, to, at) } };
    return { strips: Object.fromEntries(Object.entries(strips).map(([id, sides]) => [id, swapTab(sides, from, to, at)])) };
  });
