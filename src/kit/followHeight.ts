/** The ref of what is in a box: the box is as high as that, and goes to its next height as it moves (its own transition). */
export function followHeight(inside: HTMLElement | null) {
  const box = inside?.parentElement;
  if (!inside || !box) return;
  const watch = new ResizeObserver(() => {
    const at = document.activeElement;
    // The first time there is nowhere to come from. A field that grows with its words is never cut while they are typed.
    const atOnce = !box.style.height || (at instanceof HTMLTextAreaElement && inside.contains(at));
    box.style.transition = atOnce ? "none" : "";
    box.style.height = `${inside.offsetHeight}px`;
  });
  watch.observe(inside);
  return () => watch.disconnect();
}
