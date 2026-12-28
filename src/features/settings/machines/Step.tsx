import type { ReactNode } from "react";

type StepProps = {
  /** What it is about, drawn over it. Its words are then under that, in the middle; without it they are the dialog's title. */
  art?: ReactNode;
  words?: string;
  line?: ReactNode;
  onGo: () => void;
  children?: ReactNode;
};

/** One of the steps: what it says, and what is under it. */
export function Step({ art, words, line, onGo, children }: StepProps) {
  return (
    <form
      aria-label={words}
      className={`px-5 pb-5 ${art ? "" : "pt-4"}`}
      onSubmit={(event) => {
        event.preventDefault();
        onGo();
      }}
    >
      {art && <div className="mb-4 flex justify-center">{art}</div>}
      {(words || line) && (
        <div className={`mb-4 last:mb-0 ${art ? "text-center" : ""}`}>
          {words && <h2 className="text-name leading-7 font-strong text-pretty wrap-anywhere text-t1">{words}</h2>}
          {line && <p className={`leading-5 text-pretty wrap-anywhere text-t2 select-text ${art ? "mx-auto max-w-90" : ""}`}>{line}</p>}
        </div>
      )}
      {children}
      <button type="submit" hidden />
    </form>
  );
}
