/** Held this near an end of what scrolls, it scrolls, faster the nearer: up to this much each millisecond. */
const EDGE = 40;
const FASTEST = 0.8;

/** Scrolls `box` along while something is held near one of its ends. `at`: where the pointer is, `ms`: since the last frame, `under`: how much of its end is out of reach. Whether it moved. */
export function scrollAtEdge(box: HTMLElement, axis: "x" | "y", at: number, ms: number, under = 0): boolean {
  const { left, right, top, bottom } = box.getBoundingClientRect();
  const [start, end] = axis === "x" ? [left, right] : [top, bottom];
  const past = Math.max(0, at - (end - under - EDGE)) - Math.max(0, start + EDGE - at);
  if (!past) return false;
  const by = Math.max(-1, Math.min(1, past / EDGE)) * FASTEST * Math.max(0, ms);
  const along = axis === "x" ? "scrollLeft" : "scrollTop";
  const was = box[along];
  box[along] = was + by;
  return box[along] !== was;
}
