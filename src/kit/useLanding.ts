import { useEffect, useRef } from "react";

/** What has the keys once `on`, when what had them is gone, or takes none now. If they are somewhere else, they stay there. */
export function useLanding<Element extends HTMLElement>(on: boolean) {
  const at = useRef<Element>(null);
  useEffect(() => {
    const held = document.activeElement;
    // A page has them only for want of something in it.
    if (on && (held?.matches("body, :disabled") || held === at.current?.closest("[role=region]"))) at.current?.focus({ preventScroll: true });
  }, [on]);
  return at;
}
