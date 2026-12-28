import { create } from "zustand";
import { persist } from "./persist";

export const LAYOUTS = [
  { id: "inset", label: "Inset" },
  { id: "flat", label: "Flat" },
] as const;

export type Layout = (typeof LAYOUTS)[number]["id"];

/** The sidebar, or the right panel. */
export type Side = "side" | "panel";

/** How wide each side is until the person drags it. */
export const WIDTHS = { sideWidth: 272, panelWidth: 360 };

/** How long a side takes to open or close, with a margin (shell.css). */
const SLIDE_MS = 480;

type Frame = {
  layout: Layout;
  sidebar: boolean;
  panel: boolean;
  /** What the person dragged each side to; the window has the last word (shell.css, --sw and --pw). */
  sideWidth: number;
  panelWidth: number;
  /** The sidebar, closed, shown over the window while the pointer is on it. `leaving` while it goes. */
  peek: "no" | "yes" | "leaving";
  /** It was asked for with its button, so it stays when the pointer leaves it. */
  peekHeld: boolean;
  /** The right panel over the window, where there is no room beside the middle. */
  panelOver: boolean;
  /** Which side is opening or closing: only then do the window's edges move with an animation. */
  moving: Side | "both" | null;
};

/** The window's frame. Kept in this window, not in crewd, so it opens as it was left with nothing to wait for. */
export const useFrame = create<Frame>()(
  persist(
    (): Frame => ({ layout: "inset", sidebar: true, panel: true, ...WIDTHS, peek: "no", peekHeld: false, panelOver: false, moving: null }),
    {
      name: "crew:frame",
      partialize: ({ layout, sidebar, panel, sideWidth, panelWidth }) => ({ layout, sidebar, panel, sideWidth, panelWidth }),
    },
  ),
);

let settled: ReturnType<typeof setTimeout> | undefined;
let left: ReturnType<typeof setTimeout> | undefined;

/** What moves with a side (shell.css). */
const SLIDES = ".win-side, .win-panel, .win-cap, .win-switch, .win-notices, .win-strip, .pg, [data-slides], .win-settings > [role=region]";

/** Where it is seen: a column by its own left edge and tabs by the first of them, as its box may be laid out wider. */
function placeOf(one: HTMLElement): number {
  const { left, width } = (one.matches(".win-strip") && one.firstElementChild ? one.firstElementChild : one).getBoundingClientRect();
  const fits = parseFloat(getComputedStyle(one).getPropertyValue("--fits"));
  return fits ? left + Math.max(0, width - fits) / 2 : left;
}

/** What moves is laid out for the whole way before it sets out, where it still is, so all that is left are transforms (shell.css). */
function slide(of: Side, change: Partial<Frame>) {
  const win = document.querySelector<HTMLElement>(".win");
  if (!win || matchMedia("(prefers-reduced-motion: reduce)").matches) return useFrame.setState(change);
  clearTimeout(settled);
  const was = useFrame.getState().moving;
  const moving = was && was !== of ? "both" : of;
  if (was !== moving && was !== "both") {
    // The other side was on its way: what moves goes on from where it is seen.
    const seen = was ? [...win.querySelectorAll<HTMLElement>(SLIDES)].filter((one) => one.checkVisibility()).map((one) => ({ one, at: placeOf(one) })) : [];
    win.dataset.moving = moving;
    win.dataset.set = "";
    const off = seen.map(({ one, at }) => ({ one, by: at - placeOf(one), now: getComputedStyle(one).translate }));
    for (const { one, by, now } of off) {
      const [x = "0", y = "0px"] = now === "none" ? [] : now.split(" ");
      one.style.translate = `${parseFloat(x) + by}px ${y}`;
    }
    void getComputedStyle(win.lastElementChild!).translate;
    for (const { one } of off) one.style.translate = "";
    delete win.dataset.set;
  }
  useFrame.setState({ ...change, moving });
  settled = setTimeout(settle, SLIDE_MS);
}

export function setLayout(layout: Layout) {
  useFrame.setState({ layout });
}

/** Nothing slides from here on: each side is where it goes. */
export function settle() {
  clearTimeout(settled);
  if (useFrame.getState().moving) useFrame.setState({ moving: null });
}

export function setWidth(of: Side, width: number) {
  useFrame.setState(of === "side" ? { sideWidth: width } : { panelWidth: width });
}

/** `narrow`: the window has no room for the sidebar beside the middle, so it opens over it. */
export function toggleSidebar(narrow: boolean) {
  const { sidebar, peek } = useFrame.getState();
  if (!narrow) return slide("side", { sidebar: !sidebar, peek: "no" });
  if (peek === "yes") endPeek();
  else startPeek(true);
}

/** `tight`: there is no room for the panel beside the middle, so it opens over it. */
export function togglePanel(tight: boolean) {
  const { panel, panelOver } = useFrame.getState();
  if (tight) useFrame.setState({ panelOver: !panelOver });
  else slide("panel", { panel: !panel });
}

export function startPeek(peekHeld = false) {
  clearTimeout(left);
  useFrame.setState({ peek: "yes", peekHeld });
}

/** The pointer left it. */
export function leavePeek() {
  if (!useFrame.getState().peekHeld) endPeek();
}

/** Puts away what lies over the middle. */
export function closeOver() {
  endPeek();
  if (useFrame.getState().panelOver) useFrame.setState({ panelOver: false });
}

export function endPeek() {
  if (useFrame.getState().peek !== "yes") return;
  useFrame.setState({ peek: "leaving" });
  clearTimeout(left);
  left = setTimeout(() => useFrame.setState({ peek: "no" }), 300);
}
