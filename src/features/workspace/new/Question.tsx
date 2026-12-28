import type { ReactNode } from "react";

/** What answers one question. The question is the dialog's title. */
export const Question = ({ words, children }: { words: string; children: ReactNode }) => (
  <section aria-label={words} className="px-5 pt-4 pb-5">
    {children}
  </section>
);
