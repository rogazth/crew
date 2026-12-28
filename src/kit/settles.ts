/** How long typing rests before what it finds counts. */
const REST_MS = 400;

/** The ref of a list one looks in, in a box: the box is as high as that. While one types, and while what it found is still to come (`data-waits`), it keeps
 *  its height, and then takes the new one at once: it is not another with each letter. */
export function settles(inside: HTMLElement | null) {
  const box = inside?.parentElement;
  if (!inside || !box) return;
  let typed = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fit = () => {
    clearTimeout(timer);
    const left = typed + REST_MS - performance.now();
    if (typed && left > 0) timer = setTimeout(fit, left);
    // What it waits for changes it when it comes. The first time there is no height to keep.
    else if (!box.style.height || !inside.querySelector("[data-waits]")) {
      typed = 0;
      box.style.height = `${inside.offsetHeight}px`;
    }
  };
  const type = () => {
    typed = performance.now();
    fit();
  };
  const watch = new ResizeObserver(fit);
  watch.observe(inside);
  box.addEventListener("input", type, true);
  return () => {
    clearTimeout(timer);
    watch.disconnect();
    box.removeEventListener("input", type, true);
  };
}
