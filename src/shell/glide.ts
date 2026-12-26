export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const ease = () => getComputedStyle(document.documentElement).getPropertyValue("--ease").trim() || "ease-out";

/**
 * Calls `frame` on each frame with how far along it is, from 0 to 1 on the window's ease, then `done`. The answer stops it where it is.
 * With reduced motion the first frame is the last.
 */
export function glide(ms: number, frame: (at: number) => void, done?: () => void): () => void {
  // An animation of nothing: the browser keeps its time and works out the curve.
  const clock = new Animation(new KeyframeEffect(null, null, { duration: calm() ? 0 : ms, easing: ease(), fill: "forwards" }));
  clock.play();
  let next = 0;
  const step = () => {
    const at = clock.effect!.getComputedTiming().progress ?? 0;
    frame(at);
    if (at < 1) next = requestAnimationFrame(step);
    else done?.();
  };
  next = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(next);
    clock.cancel();
  };
}
