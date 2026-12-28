import { useState, type ReactNode } from "react";

type Held = { id: string; node: ReactNode; was: ReactNode };

/** One thing in the place of another: it comes from under it as the other goes. */
export function Swap({ id, children }: { id: string; children: ReactNode }) {
  const [held, setHeld] = useState<Held>({ id, node: children, was: null });
  if (held.id !== id) setHeld({ id, node: children, was: held.node });
  return (
    <span className="swap" data-moves={held.was !== null || undefined}>
      {held.was !== null && (
        <span key={`was ${id}`} aria-hidden data-was onAnimationEnd={() => setHeld((now) => ({ ...now, was: null }))}>
          {held.was}
        </span>
      )}
      <span key={id}>{children}</span>
    </span>
  );
}
