import { useEffect, useRef, useState } from "react";

/** What one is on stays at least this long: many calls are over before they can be read. */
const STAYS_MS = 700;

/** The value, as it was at most that long ago: of those that come and go meanwhile, only the last. */
export function useSteady<T>(value: T): T {
  const [shown, setShown] = useState(value);
  const at = useRef(0);
  useEffect(() => {
    if (at.current === 0) at.current = performance.now();
    if (value === shown) return;
    const timer = setTimeout(
      () => {
        at.current = performance.now();
        setShown(value);
      },
      at.current + STAYS_MS - performance.now(),
    );
    return () => clearTimeout(timer);
  }, [value, shown]);
  return shown;
}
