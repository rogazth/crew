import type { ReactNode } from "react";

/** A light goes through its words: they thin out as it passes, whatever is behind them. */
export function TalkLight({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <span className={`talk-light ${className}`}>
      <span>
        <span>{children}</span>
      </span>
    </span>
  );
}
