import { useLayoutEffect, useRef, useState } from "react";
import { sayCut } from "./sayCut";
import { Spinner } from "./Signal";
import "./waitLine.css";

/** How far it is, as wide with one figure as with two: nothing moves as it goes on. */
const partOf = (part: number) => `, ${`${Math.round(part * 100)}%`.padEnd(3, "\u2007")}`;

/** What is being waited for, in one line: what is done now beside the ring. Other words roll in from below as the last ones leave over them; a part
 *  that goes on is only written anew. It is as wide as its words, and stands where its box puts it. */
export function WaitLine({ text, part = null }: { text: string; /** How much of it is done, 0 to 1. */ part?: number | null }) {
  const [now, setNow] = useState({ at: 0, text, part });
  const [last, setLast] = useState<typeof now | null>(null);
  if (text !== now.text) {
    setLast(now);
    setNow({ at: now.at + 1, text, part });
  } else if (part !== now.part) setNow({ ...now, part });

  // Its place changes with its width: it slides there from where it was.
  const counts = now.part !== null;
  const line = useRef<HTMLSpanElement>(null);
  const left = useRef<number | null>(null);
  useLayoutEffect(() => {
    const node = line.current!;
    const was = left.current;
    left.current = node.offsetLeft;
    if (was === null || was === left.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    node.animate({ translate: [`${was - left.current}px 0`, "0 0"] }, { duration: 460, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  }, [now.text, counts]);

  return (
    <span ref={line} role="status" className="inline-flex h-5 max-w-full items-center gap-2 align-top leading-5 text-t2">
      <span aria-hidden className="flex flex-none">
        <Spinner />
      </span>
      <span className="relative flex min-w-0">
        {last && <Words key={last.at} {...last} leaves onGone={() => setLast(null)} />}
        <Words key={now.at} {...now} />
      </span>
    </span>
  );
}

function Words({ at, text, part, leaves, onGone }: { at: number; text: string; part: number | null; leaves?: boolean; onGone?: () => void }) {
  return (
    <span aria-hidden={leaves} onAnimationEnd={onGone} data-words={leaves ? "leave" : at > 0 ? "come" : undefined} className="flex min-w-0 whitespace-pre">
      <span className="truncate" onPointerEnter={(event) => sayCut(event.currentTarget)}>
        {text}
      </span>
      {/* Only the words are said aloud: each percent would be too much. */}
      {part !== null && (
        <span aria-hidden className="flex-none tabular-nums">
          {partOf(part)}
        </span>
      )}
    </span>
  );
}
