import { useEffect, useRef, type RefObject } from "react";

/** A wheel or a finger over what scrolls inside is for that, as long as it has something to scroll: else it is for the chat. */
export const holdsMove = (scroller: { scrollHeight: number; clientHeight: number } | null): boolean => scroller !== null && scroller.scrollHeight > scroller.clientHeight + 1;

/** Escape shuts it, unless something nearer took it already. */
export const shutsOnKey = (event: { key: string; defaultPrevented: boolean }): boolean => event.key === "Escape" && !event.defaultPrevented;

/**
 * What a line opened in the chat shuts when the person goes elsewhere: a press outside it and its line, Escape, or the chat moved by them with
 * the wheel or a finger. What moves by itself, as the chat does to follow what is written, shuts nothing, and nor does what moves inside it,
 * unless it has nothing to scroll: then the wheel is for the chat. It is shut on the click and not on the press, so that what was pressed is
 * still where it was when the click is made. `mine`: the `data-work` its line and what it opens have.
 */
export function useShutWhen(open: boolean, shut: () => void, mine: string, line: RefObject<HTMLElement | null>) {
  const last = useRef(shut);
  useEffect(() => {
    last.current = shut;
  });
  useEffect(() => {
    if (!open) return;
    const shut = () => last.current();
    const view = line.current?.closest(".talk-view");
    const inside = (target: EventTarget | null) => target instanceof Element && target.closest(`[data-work="${CSS.escape(mine)}"]`) !== null;
    const click = (event: MouseEvent) => inside(event.target) || shut();
    const key = (event: KeyboardEvent) => shutsOnKey(event) && shut();
    const moved = ({ target }: Event) => {
      const scrolls = target instanceof Element ? target.closest<HTMLElement>(".work-steps") : null;
      if (scrolls && inside(scrolls) && holdsMove(scrolls)) return;
      shut();
    };
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key);
    view?.addEventListener("wheel", moved, { passive: true });
    view?.addEventListener("touchmove", moved, { passive: true });
    return () => {
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key);
      view?.removeEventListener("wheel", moved);
      view?.removeEventListener("touchmove", moved);
    };
  }, [open, mine, line]);
}
