import type { ReactNode } from "react";

/** One of the steps: what it asks or says, and what is under it. `art`: what it is about, drawn over it; its words are then in the middle too. */
export function Step({ words, line, art, onGo, children }: { words: string; line?: ReactNode; art?: ReactNode; onGo: () => void; children?: ReactNode }) {
  return (
    <form
      aria-label={words}
      className="px-5 pt-4 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        onGo();
      }}
    >
      {art && <div className="mb-4 flex justify-center">{art}</div>}
      <div className={`mb-4 last:mb-0 ${art ? "text-center" : ""}`}>
        <h2 className="text-name leading-7 font-strong text-pretty wrap-anywhere text-t1">{words}</h2>
        {line && <p className="mx-auto max-w-90 leading-5 text-pretty wrap-anywhere text-t2 select-text">{line}</p>}
      </div>
      {children}
      <button type="submit" hidden />
    </form>
  );
}
