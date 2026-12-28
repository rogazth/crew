import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

/** The key that asked, still held down, does not answer. */
const once = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
};

/** Nor does the second press of a double one: an answer may be where the pointer already was. */
const notTwice = (event: MouseEvent) => {
  if (event.detail > 1) event.stopPropagation();
};

/** A question, in what floats: its answers under it, at the right. */
export function Asking({ question, fact, problem, children }: { question: string; /** What goes with it, and what stays. */ fact?: string; problem?: string | undefined; children: ReactNode }) {
  return (
    <div data-asks="" onKeyDownCapture={once} onClickCapture={notTwice} className="flex max-w-72 min-w-52 flex-col gap-3 p-1.5 pl-2.5">
      <span className="flex flex-col gap-1 pt-1">
        <span className="leading-5 font-medium text-pretty wrap-anywhere">{question}</span>
        {fact && <span className="text-label text-pretty text-t2">{fact}</span>}
        {problem && (
          <span role="alert" className="text-small text-bad wrap-anywhere">
            {problem}
          </span>
        )}
      </span>
      <span className="flex justify-end gap-1.5">{children}</span>
    </div>
  );
}
