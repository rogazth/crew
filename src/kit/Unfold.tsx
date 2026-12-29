import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type TransitionEvent } from "react";
import { matches } from "../lib/media";
import { MS, waitsFor } from "./unfoldTime";

const SLOW = "(prefers-reduced-motion: reduce)";

type UnfoldProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  open: boolean;
  /** Drawn only while it is open or on its way: what is in it is nowhere once it has shut. */
  children: ReactNode;
};

/**
 * What opens under a line and shuts again by its height, and pushes what is under it as it goes: short, without a bounce, and one that is
 * shut half way comes back from where it was. With the motion turned down it is there or not at once. The rest of its props go to the box.
 */
export function Unfold({ open, children, className, ...rest }: UnfoldProps) {
  const [drawn, setDrawn] = useState(open);
  const box = useRef<HTMLDivElement>(null);
  const then = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Drawn open from the start: there is nothing to grow from. */
  const asIs = useRef(open);
  if (open && !drawn) setDrawn(true);
  // It is drawn shut first, and let grow once the browser has seen it so: a change of height with nothing before it is not one. It is the
  // box that is told, and not what is drawn, as the one is not to be drawn again for the other.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (open && !asIs.current) void el.getBoundingClientRect();
    asIs.current = false;
    el.toggleAttribute("data-open", open);
  }, [open, drawn]);
  const done = () => {
    clearTimeout(then.current);
    if (!open) setDrawn(false);
  };
  useEffect(() => {
    if (open || !drawn) return;
    // With nothing to wait for (the motion is turned down, or the page is not shown) no end comes.
    then.current = setTimeout(done, waitsFor(matches(SLOW)));
    return () => clearTimeout(then.current);
  });
  const ended = ({ target, currentTarget, propertyName }: TransitionEvent) => target === currentTarget && propertyName === "grid-template-rows" && done();
  if (!drawn) return null;
  return (
    <div
      {...rest}
      ref={box}
      inert={!open}
      onTransitionEnd={ended}
      style={{ transitionDuration: `${MS}ms, ${MS * 0.7}ms`, ...rest.style }}
      className={`grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity] ease-out data-open:grid-rows-[1fr] data-open:opacity-100 motion-reduce:transition-none ${className ?? ""}`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
