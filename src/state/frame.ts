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
  /** A side is opening or closing: only then do the window's edges move with an animation. */
  moving: boolean;
};

/** The window's frame. Kept in this window, not in crewd, so it opens as it was left with nothing to wait for. */
export const useFrame = create<Frame>()(
  persist(
    (): Frame => ({ layout: "inset", sidebar: true, panel: true, ...WIDTHS, peek: "no", peekHeld: false, panelOver: false, moving: false }),
    {
      name: "crew:frame",
      partialize: ({ layout, sidebar, panel, sideWidth, panelWidth }) => ({ layout, sidebar, panel, sideWidth, panelWidth }),
    },
  ),
);

let settled: ReturnType<typeof setTimeout> | undefined;
let left: ReturnType<typeof setTimeout> | undefined;

function slide(change: Partial<Frame>) {
  clearTimeout(settled);
  useFrame.setState({ ...change, moving: true });
  settled = setTimeout(() => useFrame.setState({ moving: false }), SLIDE_MS);
}

export function setLayout(layout: Layout) {
  useFrame.setState({ layout });
}

export function setWidth(of: Side, width: number) {
  useFrame.setState(of === "side" ? { sideWidth: width } : { panelWidth: width });
}

/** `narrow`: the window has no room for the sidebar beside the middle, so it opens over it. */
export function toggleSidebar(narrow: boolean) {
  const { sidebar, peek } = useFrame.getState();
  if (!narrow) return slide({ sidebar: !sidebar, peek: "no" });
  if (peek === "yes") endPeek();
  else startPeek(true);
}

/** `tight`: there is no room for the panel beside the middle, so it opens over it. */
export function togglePanel(tight: boolean) {
  const { panel, panelOver } = useFrame.getState();
  if (tight) useFrame.setState({ panelOver: !panelOver });
  else slide({ panel: !panel });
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
