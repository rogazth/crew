import type { ReactNode } from "react";

/** One of the steps: what it asks or says, and what is under it. */
export function Step({ words, onGo, children }: { words: string; onGo: () => void; children: ReactNode }) {
  return (
    <form
      aria-label={words}
      className="px-5 pt-4 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        onGo();
      }}
    >
      <h2 className="mb-4 text-name leading-7 font-strong text-pretty wrap-anywhere text-t1">{words}</h2>
      {children}
      <button type="submit" hidden />
    </form>
  );
}
