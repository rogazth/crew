import { useEffect, useEffectEvent, type ReactNode } from "react";
import { APP_LINE } from "./apps";

/** A line on its way out. It is nothing to press any more. */
export function Taken({ onGone, children }: { onGone: () => void; children: ReactNode }) {
  const onStill = useEffectEvent(onGone);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) onStill();
  }, []);
  return (
    <span aria-hidden className={`${APP_LINE} apps-taken overflow-hidden`} onAnimationEnd={onGone}>
      {children}
    </span>
  );
}
