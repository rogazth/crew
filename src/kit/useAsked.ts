import { useEffect, useRef, type RefObject } from "react";

/** The keys go to the bar as it opens, and each time it is `asked` for again, with its words chosen. Come back to with its page, it has them as it was left. */
export function useAsked(field: RefObject<HTMLInputElement | null>, asked: number) {
  const seen = useRef(asked);
  useEffect(() => {
    if (seen.current === asked && document.activeElement === field.current) return;
    seen.current = asked;
    field.current?.select();
  }, [field, asked]);
}
