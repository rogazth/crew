import type { ReactNode } from "react";
import { useLanding } from "../../kit/useLanding";

/** A line of a card that is pressed whole. The rule over it goes while it or the one before is lit (`lit:` is in styles/index.css). `back`: the keys go on from it. `wide`: only where there is room. */
export function Line({ label, back = false, off = false, wide = false, onPress, children }: { label: string; back?: boolean; off?: boolean; wide?: boolean; onPress: () => void; children: ReactNode }) {
  const button = useLanding<HTMLButtonElement>(back);
  return (
    <div role="listitem" data-press data-disabled={off || undefined} className={`group/row relative rounded-r2 lit:z-1 lit:bg-lit ${wide ? "@max-[560px]:hidden" : ""}`}>
      <button ref={button} type="button" aria-label={label} disabled={off} className="absolute inset-0 rounded-r2" onClick={onPress} />
      <div className="pointer-events-none relative mx-2.5 flex items-start gap-3 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-lit/row:shadow-none">{children}</div>
    </div>
  );
}
