const MOVE = { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/** Whatever `row` comes to hold, its button goes to its new width instead of jumping to it. The answer stops it. */
export function followWidth(row: HTMLElement | null): (() => void) | undefined {
  if (!row) return;
  const button = row.closest("button")!;
  let [wide, moving]: [number, Animation | null] = [button.offsetWidth, null];
  // Its width at each frame, whoever changed it: a change of the row starts from there.
  const size = new ResizeObserver(() => (wide = button.offsetWidth));
  const held = new MutationObserver(() => {
    moving?.cancel();
    const to = button.offsetWidth;
    if (to === wide || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const widths = [`${wide}px`, `${to}px`];
    // react-doctor-disable-next-line react-doctor/no-layout-property-animation -- one button, for 180 ms: what is beside it has to give it its room
    moving = button.animate({ width: widths, minWidth: widths }, MOVE);
  });
  size.observe(button);
  held.observe(row, { childList: true });
  return () => {
    size.disconnect();
    held.disconnect();
    moving?.cancel();
  };
}
