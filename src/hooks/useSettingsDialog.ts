// What moves a settings dialog (SettingsDialog.tsx) in and out: one spring for the backdrop and the
// dialog together. Nothing changes size and the window behind holds still.
import { useLayoutEffect, useRef, useState } from "react";
import { Spring, frames, reducedMotion } from "../lib/spring";

/**
 * Softer and a little under-damped (ζ ≈ 0.8): it eases in over about 300ms
 * with the faintest give at the end, and a close mid-way turns back with the
 * speed it had.
 */
const TUNE = { stiffness: 240, damping: 25 };

/**
 * Holds what the dialog shows through its way out: `target` is what the
 * caller has open (null once it lets go), `shown` stays until the spring has
 * landed shut. Painted before the browser paints, so the first frame is
 * already the spring's. `data-dialog-up` on the root puts the notifications
 * under its backdrop (index.css).
 */
export function useSettingsDialog<T>(target: T | null) {
  const [shown, setShown] = useState<T | null>(target);
  if (target !== null && target !== shown) setShown(target);
  const open = target !== null;
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const spring = useRef(new Spring(0));

  useLayoutEffect(() => {
    const s = spring.current;
    s.to = open ? 1 : 0;
    const paint = () => {
      // The opacities clamp; the slide takes the spring's give as it is.
      const x = Math.min(1, Math.max(0, s.x));
      const root = document.documentElement;
      if (x === 0) delete root.dataset.dialogUp;
      else root.dataset.dialogUp = "";
      if (backdrop.current) backdrop.current.style.opacity = String(x);
      if (panel.current) {
        panel.current.style.opacity = String(x);
        panel.current.style.transform = `translateY(${(1 - s.x) * 4}px)`;
      }
    };
    const land = () => {
      if (!open) setShown(null);
    };
    if (reducedMotion()) {
      s.snap();
      paint();
      return land();
    }
    paint();
    return frames((dt, stalled) => {
      s.step(dt, TUNE);
      const done = stalled || s.settled(0.001);
      if (done) s.snap();
      paint();
      if (done) land();
      return !done;
    });
  }, [open, shown]);

  return { shown, leaving: !open, backdrop, panel };
}
