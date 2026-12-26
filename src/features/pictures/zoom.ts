/** How a picture is seen: `scale` times as large as when it is whole, and how far its middle is from the window's. */
export type View = { scale: number; x: number; y: number };
export type Point = { x: number; y: number };

export const WHOLE: View = { scale: 1, x: 0, y: 0 };
const MOST = 8;

/** Zooms to `scale` and leaves what is at a point, from the window's middle, where it is. `own`: how many times larger than it is shown the picture is. */
export function zoomTo(view: View, scale: number, at: Point, own: number): View {
  const next = Math.min(Math.max(MOST, own * 4), scale);
  if (next <= 1) return WHOLE;
  const by = next / view.scale;
  return { scale: next, x: at.x - (at.x - view.x) * by, y: at.y - (at.y - view.y) * by };
}

/** Moves it about. The middle of the window is always over some of it, so it is never lost. `size`: what it measures whole. */
export function moveBy(view: View, by: Point, size: { width: number; height: number }): View {
  const held = (to: number, side: number) => Math.min((side * view.scale) / 2, Math.max((-side * view.scale) / 2, to));
  return { ...view, x: held(view.x + by.x, size.width), y: held(view.y + by.y, size.height) };
}

/** Where a click goes: to the picture's own pixels, or closer when it is already near them. */
export const clickScale = (own: number): number => (own >= 1.5 ? own : 2.5);

/** A pinch comes as a wheel with small steps, and a mouse's wheel with big ones, held to a notch's worth. */
export const wheelScale = (scale: number, deltaY: number): number => scale * Math.exp(-Math.max(-40, Math.min(40, deltaY)) / 100);
