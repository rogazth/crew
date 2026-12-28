import { useEffect, useRef, useState } from "react";
import type { Formula as Written } from "../lib/formulas";
import { useNear } from "./useNear";

const drawing = () => import("./drawFormula");

/** A formula, once it is near the screen: what draws it comes with the first one. One that can't be read stays as it was written. */
export function Formula({ formula: { raw, text, block } }: { formula: Written }) {
  const [near, seen] = useNear(true);
  const place = useRef<HTMLSpanElement>(null);
  const [read, setRead] = useState<{ of: string; drawn: boolean } | null>(null);
  useEffect(() => {
    if (!near || read?.of === raw) return;
    let over = false;
    // Away from what serves it, it is its words, and asked for again the next time it comes near.
    void drawing().then(({ drawFormula }) => over || setRead({ of: raw, drawn: drawFormula(place.current!, text, block) }), () => {});
    return () => void (over = true);
  }, [near, raw, text, block, read]);
  const drawn = read?.of === raw && read.drawn;
  return (
    <span ref={seen} className="md-formula" data-block={block || undefined} data-drawn={drawn || undefined}>
      <span className={drawn ? "md-source" : read ? undefined : "md-wait"}>{raw.trim()}</span>
      <span ref={place} aria-hidden data-by-scroll className={block ? "sides md-formula-lines" : undefined} />
    </span>
  );
}
