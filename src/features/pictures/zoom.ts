/** How a picture is seen: `scale` times as large as when it is whole, and how far its middle is from the window's. */
export type View = { scale: number; x: number; y: number };
export type Point = { x: number; y: number };

export const WHOLE: View = { scale: 1, x: 0, y: 0 };
const most = (own: number) => Math.max(8, own * 4);

/** Zooms to `scale` and leaves what is at a point, from the window's middle, where it is. `own`: how many times larger than it is shown the picture is. */
export function zoomTo(view: View, scale: number, at: Point, own: number): View {
  const next = Math.min(most(own), scale);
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

export type Size = { width: number; height: number };

/** What is pulled past where it goes follows less and less. `side`: what it has to move in. */
export const give = (by: number, side: number): number => (by * 0.55 * side) / (side + 0.55 * Math.abs(by));

/** Two fingers that were around `from` are around `to`, `ratio` times as far apart: what was between them still is. Past whole, or too close, it gives. */
export function pinch(view: View, from: Point, to: Point, ratio: number, own: number): View {
  const asked = view.scale * ratio;
  const scale = asked < 1 ? Math.sqrt(asked) : asked > most(own) ? most(own) * (asked / most(own)) ** 0.3 : asked;
  const by = scale / view.scale;
  return { scale, x: to.x - (from.x - view.x) * by, y: to.y - (from.y - view.y) * by };
}

/** How far its middle may go with no gap at an edge it could cover. */
const room = (side: number, scale: number, stage: number) => Math.max(0, (side * scale - stage) / 2);
const held = (to: number, most: number) => Math.min(most, Math.max(-most, to));

/** Where a finger leaves it: over the whole window, as far as it goes. */
export function within(view: View, size: Size, stage: Size): View {
  if (view.scale <= 1) return WHOLE;
  return { ...view, x: held(view.x, room(size.width, view.scale, stage.width)), y: held(view.y, room(size.height, view.scale, stage.height)) };
}

/** While a finger moves it: past that it gives. */
export function pulled(view: View, size: Size, stage: Size): View {
  const { x, y } = within(view, size, stage);
  return { ...view, x: x + give(view.x - x, stage.width), y: y + give(view.y - y, stage.height) };
}

/** A whole picture held at `from`, by a finger that is now `by` from there: down it goes along, smaller the lower. `there`: how much of the ground is left. */
export function lowered(from: Point, by: Point, stage: Size): { view: View; there: number } {
  const down = by.y < 0 ? give(by.y, stage.height) : by.y;
  const far = Math.max(0, down) / stage.height;
  const scale = 1 - Math.min(0.3, far * 0.6);
  return { view: { scale, x: from.x * (1 - scale) + by.x, y: from.y * (1 - scale) + down }, there: 1 - Math.min(1, far * 1.6) };
}
