import { useLayoutEffect, useRef, useState } from "react";

/** How wide an element is. While a pane is dragged it is told once it rests. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current!;
    setWidth(element.clientWidth);
    let resting: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(resting);
      resting = setTimeout(() => setWidth(element.clientWidth), 100);
    });
    observer.observe(element);
    return () => {
      clearTimeout(resting);
      observer.disconnect();
    };
  }, []);
  return [ref, width] as const;
}
