import { useEffect, useState } from "react";
import { Card } from "../../kit/Card";
import { Note } from "../../kit/Note";
import { Spinner } from "../../kit/Signal";
import { runSaid, type RoutineRun } from "../../lib/routines";
import { useRoutinesAsked, watchRuns } from "../../state/routines";

/** Its machine keeps what this many delivered. */
const SHOWN = 10;

/** What it did the last times, only to read. */
export function LastRuns({ id, timeZone }: { id: string; timeZone: string | undefined }) {
  const runs = useRoutinesAsked((state) => state.runs[id]);
  useEffect(() => watchRuns(id), [id]);
  return runs && <RunList runs={runs.list} told={runs.told} timeZone={timeZone} />;
}

/** `told`: what each delivered is kept, so one with nothing had nothing to say. */
export function RunList({ runs, told, timeZone }: { runs: readonly RoutineRun[]; told: boolean; timeZone: string | undefined }) {
  if (runs.length === 0) return <Note>No runs yet</Note>;
  return (
    <Card role="list" aria-label="Last runs">
      {runs.slice(0, SHOWN).map((run) => (
        <Run key={run.id} run={run} told={told} timeZone={timeZone} />
      ))}
    </Card>
  );
}

function Run({ run, told, timeZone }: { run: RoutineRun; told: boolean; timeZone: string | undefined }) {
  const [whole, setWhole] = useState(false);
  /** Two lines are not enough for its words, as wide as they are now. */
  const [cut, setCut] = useState(false);
  const watch = (words: HTMLElement | null) => {
    if (!words || whole) return;
    const sized = new ResizeObserver(() => setCut(words.scrollHeight > words.clientHeight + 1));
    sized.observe(words);
    return () => sized.disconnect();
  };
  const { text, when, word, failed } = runSaid(run, told, timeZone);
  const said = <span ref={watch} className={`leading-5 ${failed && !word ? "text-bad" : "text-t1"} wrap-anywhere whitespace-pre-line ${whole ? "" : "line-clamp-2"}`}>{text}</span>;
  return (
    <div role="listitem" className="mx-2.5 flex items-start gap-3 py-2 shadow-[0_-1px_var(--line)] first:shadow-none">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {cut ? (
          <button type="button" aria-expanded={whole} title={whole ? "Show less" : "Show all"} className="rounded-r1 text-left select-text" onClick={() => setWhole(!whole)}>
            {said}
          </button>
        ) : (
          said
        )}
        <span className="text-small text-t3">{when}</span>
      </span>
      {run.status === "running" && (
        <span className="grid h-5 place-items-center">
          <Spinner />
        </span>
      )}
      {word && <span className={`flex-none text-small leading-5 font-medium ${failed ? "text-bad" : "text-t3"}`}>{word}</span>}
    </div>
  );
}
