import type { ReactNode } from "react";
import { IconButton } from "../../../kit/IconButton";

/** One question, and what answers it. */
export function Question({ words, onBack, children }: { words: string; /** It is inside another: the way back to it. */ onBack?: () => void; children: ReactNode }) {
  return (
    <section aria-label={words} className="px-5 pt-4 pb-5">
      <header className="mb-4 flex h-7 items-center gap-1">
        {onBack && <IconButton icon="back" label="Back" className="-ml-1.5" onClick={onBack} />}
        <h2 className="min-w-0 truncate text-name font-strong text-t1">{words}</h2>
      </header>
      {children}
    </section>
  );
}
