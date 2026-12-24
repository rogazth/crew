import { useSyncExternalStore } from "react";

export const LAYOUTS = ["inset", "flat", "floating", "island"] as const;
export const THEMES = ["light", "dark", "system"] as const;
export type Layout = (typeof LAYOUTS)[number];
export type Theme = (typeof THEMES)[number];
export type Edge = "side" | "panel";

/** Below this the sides are drawers over the center. */
const NARROW = "(max-width: 900px)";
const DARK = "(prefers-color-scheme: dark)";
const KEY = "crew-shell";

export const WIDTHS: Record<Edge, { min: number; max: number; initial: number }> = {
  side: { min: 220, max: 380, initial: 272 },
  panel: { min: 280, max: 560, initial: 360 },
};

/** What survives a reload. */
interface Prefs {
  layout: Layout;
  theme: Theme;
  side: "open" | "collapsed";
  panel: "open" | "closed";
  sideWidth: number;
  panelWidth: number;
}

interface State extends Prefs {
  narrow: boolean;
  drawer: Edge | null;
  systemDark: boolean;
  /** The picker, which is not part of the shell. */
  bar: boolean;
  /** The selected row of the sidebar. */
  current: string;
}

const defaults: Prefs = { layout: "inset", theme: "system", side: "open", panel: "open", sideWidth: WIDTHS.side.initial, panelWidth: WIDTHS.panel.initial };

const oneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined => options.find((o) => o === value);
const clamp = (edge: Edge, width: number) => Math.round(Math.min(WIDTHS[edge].max, Math.max(WIDTHS[edge].min, width)));

function readSaved(): Partial<Prefs> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" ? (raw as Partial<Prefs>) : {};
  } catch {
    return {};
  }
}

/** Each field is checked, so an old or hand-edited value cannot break the page. */
function check(from: Partial<Record<keyof Prefs, unknown>>): Partial<Prefs> {
  const found: Partial<Prefs> = {
    layout: oneOf(LAYOUTS, from.layout),
    theme: oneOf(THEMES, from.theme),
    side: oneOf(["open", "collapsed"] as const, from.side),
    panel: oneOf(["open", "closed"] as const, from.panel),
    sideWidth: typeof from.sideWidth === "number" ? clamp("side", from.sideWidth) : undefined,
    panelWidth: typeof from.panelWidth === "number" ? clamp("panel", from.panelWidth) : undefined,
  };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined));
}

/** URL params win over what was saved, and are not saved themselves. */
let saved = check(readSaved());
const params = new URLSearchParams(location.search);
const narrowQuery = matchMedia(NARROW);
const darkQuery = matchMedia(DARK);

let state: State = {
  ...defaults,
  ...saved,
  ...check(Object.fromEntries(params)),
  narrow: narrowQuery.matches,
  drawer: null,
  systemDark: darkQuery.matches,
  bar: params.get("bar") !== "0",
  current: "New chat",
};

const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function save(patch: Partial<Prefs>) {
  set(patch);
  saved = { ...saved, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private mode: the shell works the same, it just does not remember.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useShell<T>(select: (state: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

const isDark = (s: State) => s.theme === "dark" || (s.theme === "system" && s.systemDark);
export const useDark = () => useShell(isDark);

/** Applies a change without animating it: only a change of layout or of a side should move. */
function still(change: () => void) {
  const root = document.documentElement;
  root.classList.add("no-transitions");
  change();
  root.dataset.theme = isDark(state) ? "dark" : "light";
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("no-transitions")));
}

export const setLayout = (layout: Layout) => save({ layout });
export const setTheme = (theme: Theme) => still(() => save({ theme }));
export const toggleTheme = () => setTheme(isDark(state) ? "light" : "dark");
export const setBar = (bar: boolean) => set({ bar });
export const toggleBar = () => set({ bar: !state.bar });
export const setCurrent = (current: string) => set({ current, drawer: null });
export const setWidth = (edge: Edge, width: number) => save(edge === "side" ? { sideWidth: clamp(edge, width) } : { panelWidth: clamp(edge, width) });

/** In a narrow window "open" means the drawer, which is not remembered. */
export function openEdge(edge: Edge) {
  if (state.narrow) set({ drawer: edge });
  else save(edge === "side" ? { side: "open" } : { panel: "open" });
}

export function closeEdge(edge: Edge) {
  if (state.narrow) set({ drawer: null });
  else save(edge === "side" ? { side: "collapsed" } : { panel: "closed" });
}

export const closeDrawer = () => set({ drawer: null });

still(() => {});
narrowQuery.addEventListener("change", (e) => still(() => set({ narrow: e.matches, drawer: null })));
darkQuery.addEventListener("change", (e) => still(() => set({ systemDark: e.matches })));
