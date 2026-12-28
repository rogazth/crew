import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../kit/Button";
import { useTap } from "../../kit/useTap";
import { matches, PHONE } from "../../lib/media";
import { draftOf, useDrafts } from "../../state/drafts";
import { fieldOf } from "../../state/fieldFocus";
import { saidIn } from "./selected";

/** How long a selection has to stay as it is: it is still being made while a key or a handle moves it. */
const SETTLES_MS = 160;
const GAP = 6;

/** Takes what is selected of an answer to where one writes. With a pointer it is by the selection; on a phone, where the system has its own
 *  menu there, over the composer (chat.css). */
export function AskSelected({ sessionId }: { sessionId: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);

  const look = useEffectEvent(() => {
    const view = mark.current!.parentElement!.querySelector(".talk-view")!;
    if (!pressing.current) setSaid(fieldOf(sessionId) ? saidIn(view, getSelection()) : null);
  });
  const leave = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || said === null) return;
    // It is this that closes, and nothing behind it.
    event.preventDefault();
    event.stopPropagation();
    setSaid(null);
  });
  useEffect(() => {
    let timer = 0;
    let down = false;
    const settle = () => {
      clearTimeout(timer);
      if (getSelection()?.isCollapsed !== false) look();
      else if (!down) timer = window.setTimeout(look, SETTLES_MS);
    };
    const press = ({ type, pointerType }: PointerEvent) => {
      down = type === "pointerdown" && pointerType === "mouse";
      if (!down) settle();
    };
    const ways = ["pointerdown", "pointerup", "pointercancel"] as const;
    document.addEventListener("selectionchange", settle);
    for (const way of ways) document.addEventListener(way, press, true);
    document.addEventListener("keydown", leave, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", settle);
      for (const way of ways) document.removeEventListener(way, press, true);
      document.removeEventListener("keydown", leave, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (said === null || matches(PHONE)) return;
    const view = mark.current!.parentElement!.querySelector(".talk-view")!;
    const one = box.current!;
    let frame = 0;
    const place = () => {
      const selection = getSelection();
      const rects = selection?.rangeCount ? selection.getRangeAt(0).getClientRects() : null;
      const [first, last] = [rects?.[0], rects?.[rects.length - 1]];
      if (!first || !last) return;
      const { top, left, bottom, width } = view.getBoundingClientRect();
      const out = last.bottom < top || first.top > bottom;
      one.style.visibility = out ? "hidden" : "";
      const above = first.top - top - one.offsetHeight - GAP;
      const y = above >= GAP ? above : Math.min(last.bottom - top + GAP, bottom - top - one.offsetHeight - GAP);
      const x = Math.max(GAP, Math.min((first.left + first.right - one.offsetWidth) / 2 - left, width - one.offsetWidth - GAP));
      one.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    place();
    view.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
    };
  }, [said]);

  const tap = useTap(() => {
    pressing.current = false;
    const field = fieldOf(sessionId);
    if (said === null || !field) return;
    field.hold([...(draftOf(useDrafts.getState(), sessionId).extras ?? []), { id: crypto.randomUUID(), kind: "quote", text: said }]);
    getSelection()?.removeAllRanges();
    setSaid(null);
    field.focus();
  });
  return (
    <>
      <span ref={mark} hidden />
      {said !== null && (
        <div ref={box} className="talk-ask">
          <Button
            small
            {...tap}
            // The tap itself may let go of what is selected.
            onPointerDown={(event) => {
              pressing.current = true;
              tap.onPointerDown?.(event);
            }}
            onPointerLeave={() => (pressing.current = false)}
            onMouseDown={(event) => event.preventDefault()}
          >
            Ask about this
          </Button>
        </div>
      )}
    </>
  );
}
