import type { ReactNode } from "react";
import { useDraft } from "./draft";

/** One question, and what answers it. */
export function Question({ words, children }: { words: string; children: ReactNode }) {
  const back = useDraft((state) => state.back);
  return (
    <section aria-label={words} data-back={back || undefined} className="making-question flex min-h-0 flex-1 flex-col">
      <h1 className="making-words">{words}</h1>
      <div className="mt-5 flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}
