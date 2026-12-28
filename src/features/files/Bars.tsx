import { useRef, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { FindBar } from "../../kit/FindBar";
import { useAsked } from "../../kit/useAsked";
import type { Doc } from "./doc";
import { closeBar, findWords, putWords, replace, step, useBars } from "./finding";

/** What ⌘F, and the like, open over a file. */
export function Bars({ doc }: { doc: Doc }) {
  const bar = useBars((bars) => bars[doc.key]);
  if (!bar) return null;
  if (bar.is === "line") return <LineBar doc={doc} asked={bar.asked} />;
  return (
    <>
      <FindBar label="Find in file" query={bar.query} found={bar.found} asked={bar.asked} onQuery={(query) => findWords(doc, query)} onStep={(by) => step(doc, by)} onClose={() => closeBar(doc)} />
      {bar.with !== null && (
        <Over className="top-13" label="Replace in file" onLeave={() => closeBar(doc)} onDone={() => replace(doc, false)}>
          <input type="text" aria-label="Replace with" placeholder="Replace with" spellCheck={false} autoComplete="off" value={bar.with} onChange={(event) => putWords(doc, event.target.value)} className={FIELD} />
          <Button small look="quiet" disabled={!bar.found?.count} onClick={() => replace(doc, false)}>
            Replace
          </Button>
          <Button small look="quiet" disabled={!bar.found?.count} onClick={() => replace(doc, true)}>
            All
          </Button>
        </Over>
      )}
    </>
  );
}

const FIELD = "h-7 min-w-0 flex-1 pl-2 text-t1 outline-none placeholder:text-t3";

function LineBar({ doc, asked }: { doc: Doc; asked: number }) {
  const field = useRef<HTMLInputElement>(null);
  useAsked(field, asked);
  const go = () => {
    const [line, column] = field.current!.value.split(/[:,]/).map(Number);
    closeBar(doc);
    if (line) doc.goTo(line, column || 1);
  };
  const what = doc.cells ? "row" : "line";
  return (
    <Over className="top-2" label={`Go to ${what}`} onLeave={() => closeBar(doc)} onDone={go}>
      <input ref={field} type="text" inputMode="numeric" aria-label={what === "row" ? "Row" : "Line"} placeholder={`Go to ${what}`} spellCheck={false} autoComplete="off" className={FIELD} />
    </Over>
  );
}

/** As the find bar (kit/FindBar.tsx), for one field more. */
function Over({ label, className, onLeave, onDone, children }: { label: string; className: string; onLeave: () => void; onDone: () => void; children: ReactNode }) {
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onLeave();
  };
  const done = (event: FormEvent) => {
    event.preventDefault();
    onDone();
  };
  return (
    <form aria-label={label} onKeyDown={press} onSubmit={done} className={`no-drag absolute right-3 z-20 flex w-72 max-w-[calc(100%-1.5rem)] items-center gap-0.5 rounded-r3 bg-pop p-1 shadow-float transition-opacity duration-120 ease-out starting:opacity-0 ${className}`}>
      {children}
    </form>
  );
}
