import type { Tab } from "../../state/tabs";

/** What a phone shows, one at a time. */
export type Screen =
  /** The sidebar, which is under all of them. */
  | { on: "list" }
  /** Settings, the app's (null) or a workspace's: their sections (null), or one of them, what is open inside it, and what is open in that in turn. */
  | { on: "settings"; workspace: string | null; section: string | null; inside: string | null; path: readonly string[]; errand: string | null }
  /** What the desktop has in a tab. `inside`: what is open of a place, and what that is within; null for its list. */
  | { on: "page"; workspaceId: string; tab: Tab; inside: { id: string; within: string | null } | null };

/** A screen, and which step of the browser's history it came with. */
export type Step = { screen: Screen; at: number };

export const LIST: Screen = { on: "list" };

/** What was asked for while a machine makes it is the same page as what it made: `now` says what a tab goes by since. */
export function same(one: Screen, other: Screen, now: (key: string) => string = (key) => key): boolean {
  if (one.on === "settings")
    return other.on === "settings" && one.workspace === other.workspace && one.section === other.section && one.inside === other.inside && one.path.join() === other.path.join();
  if (one.on === "list" || other.on !== "page") return one.on === other.on;
  return one.workspaceId === other.workspaceId && now(one.tab.key) === now(other.tab.key) && one.inside?.id === other.inside?.id;
}

/** How the screen that was in front went: it is still there, under what comes; it is another now, in its place; or it is no more. `apart`: what comes
 *  has nothing to do with it, as what a notice opens, and all there was goes with it. */
export type Fate = "stays" | "became" | "gone" | "apart";

/** What to do with the way, once something else is on screen: `on` it, `back` to one of its steps, in the `place` of the last one, or `first`, right over the list. */
export type Move = { to: "on" } | { to: "first" } | { to: "back"; step: number } | { to: "place" } | null;

/** What is come to is on top of what was there, but for what it was opened from: that is the way back. */
export function moveTo(way: readonly Step[], now: Screen, fate: Fate, name?: (key: string) => string): Move {
  const last = way.length - 1;
  if (fate === "apart" && now.on !== "list" && last > 0 && !(last === 1 && same(way[1]!.screen, now, name))) return { to: "first" };
  if (same(way[last]!.screen, now, name)) return null;
  if (now.on === "list") return { to: "back", step: 0 };
  const under = way[last - 1];
  // Back at what they went to the app's own from, or at the start of what was open in it, however far in.
  const was = now.on === "settings" && way[last]!.screen.on === "settings" ? way.findLastIndex(({ screen }) => same(screen, now)) : -1;
  if (was >= 0) return { to: "back", step: was };
  // Closed whole, whatever was open of them.
  if (fate === "gone" && way[last]!.screen.on === "settings" && now.on !== "settings") return { to: "back", step: Math.max(0, way.findLastIndex(({ screen }) => screen.on !== "settings")) };
  if (under && (fate === "gone" || same(under.screen, now, name))) return { to: "back", step: last - 1 };
  return fate === "stays" || fate === "apart" ? { to: "on" } : { to: "place" };
}

/** What became of an open tab, by the ones there were and the ones there are. */
export function fateOf(key: string, before: readonly { key: string }[], now: readonly { key: string }[]): { fate: Fate; as?: string } {
  if (now.some((tab) => tab.key === key)) return { fate: "stays" };
  const at = before.findIndex((tab) => tab.key === key);
  const there = now[at];
  // The last one that goes leaves a new tab, which is nobody's.
  const took = at >= 0 && now.length === before.length && there && there.key !== "new" && !before.some((tab) => tab.key === there.key);
  return took ? { fate: "became", as: there.key } : { fate: "gone" };
}

const TOOK_NEW = new Set(["files", "browser", "terminal"]);

/** Files, a page or a terminal take a new tab's step once that tab is gone. */
export function tookPlace(fromKey: string, toKind: string, newIsOpen: boolean): boolean {
  return fromKey === "new" && !newIsOpen && TOOK_NEW.has(toKind);
}

/**
 * What a tab is called after this change, when it became another. A new tab that files, a page or a terminal
 * already open took the place of goes by that one: the strip is shorter, so `fateOf` does not see a swap.
 */
export function nameOf(key: string, before: readonly { key: string }[], now: readonly { key: string; kind?: string }[], active: string): string | null {
  const { as } = fateOf(key, before, now);
  if (as) return as;
  if (!tookPlace(key, now.find((tab) => tab.key === active)?.kind ?? "", now.some((tab) => tab.key === "new"))) return null;
  const open = now.find((tab) => tab.key === active);
  return open && before.some((tab) => tab.key === open.key) ? open.key : null;
}
