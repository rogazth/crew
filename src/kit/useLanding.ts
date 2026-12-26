import { useEffect, useRef } from "react";

/** What has the keys once `on`, when what had them is gone, or takes none now. If they are somewhere else, they stay there. */
export function useLanding<Element extends HTMLElement>(on: boolean) {
  const at = useRef<Element>(null);
  useEffect(() => {
    if (on && document.activeElement?.matches("body, :disabled")) at.current?.focus({ preventScroll: true });
  }, [on]);
  return at;
}
