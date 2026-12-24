import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { guide, guideDone } from "./content";
import { icons } from "./icons";

const total = guide.reduce((sum, group) => sum + group.tasks.length, 0);
const cheer = (share: number) => (share >= 1 ? "All done!" : share > 0.5 ? "Almost there!" : "Great start!");

type Group = (typeof guide)[number];
const finished = (group: Group, done: ReadonlySet<string>) => group.tasks.every((task) => done.has(task));
/** Tasks open one after the other; the ones already done can always be undone. */
const isLocked = (group: Group, index: number, done: ReadonlySet<string>) => !done.has(group.tasks[index]!) && group.tasks.slice(0, index).some((task) => !done.has(task));

/** The card with the progress. It grows up over the news into the checklist. */
export function Guide() {
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed");
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set(guideDone));
  const [height, setHeight] = useState<number>();
  const content = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  const share = done.size / total;

  useLayoutEffect(() => {
    const element = content.current;
    if (phase !== "open" || !element) return;
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    setHeight(element.offsetHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, [phase]);

  // The focus follows the card: to the checklist when it opens, back to the summary when it closes.
  useEffect(() => {
    if (phase === "open") {
      opened.current = true;
      content.current?.focus({ preventScroll: true });
    } else if (phase === "closed" && opened.current) {
      summary.current?.focus({ preventScroll: true });
    }
  }, [phase]);

  // On the document: a finished group folds with the focus inside, and the focus goes to the page.
  useEffect(() => {
    if (phase !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("[role=menu], [role=dialog]")) return;
      e.preventDefault();
      setPhase("closing");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [phase]);

  return (
    <div className="guide-slot">
      <div className="guide" data-phase={phase} style={phase === "open" ? { height } : undefined}>
        {phase === "closed" ? (
          <button ref={summary} type="button" className="guide-content summary" aria-expanded={false} onClick={() => setPhase("open")}>
            <span className="summary-title">
              Getting started
              <icons.chevronRight size={13} />
            </span>
            <span className="summary-text">
              {Math.round(share * 100)}% done · <span>{cheer(share)}</span>
            </span>
            <span className="summary-track">
              <i style={{ width: `${Math.round(share * 100)}%` }} />
            </span>
          </button>
        ) : (
          <div ref={content} className="guide-content" tabIndex={-1} onAnimationEnd={(e) => phase === "closing" && e.target === e.currentTarget && setPhase("closed")}>
            <Checklist done={done} onChange={setDone} onClose={() => setPhase("closing")} />
          </div>
        )}
      </div>
    </div>
  );
}

interface ChecklistProps {
  done: ReadonlySet<string>;
  onChange: (done: ReadonlySet<string>) => void;
  onClose: () => void;
}

function Checklist({ done, onChange, onClose }: ChecklistProps) {
  const [expanded, setExpanded] = useState<Group | undefined>(() => guide.find((group) => !finished(group, done)));

  const toggle = (group: Group, task: string) => {
    const next = new Set(done);
    if (!next.delete(task)) next.add(task);
    onChange(next);
    if (finished(group, next)) setExpanded(guide.find((other) => !finished(other, next)));
  };

  return (
    <section className="checklist" aria-label="Getting started">
      <header className="checklist-head">
        <h3>Getting started</h3>
        <button type="button" aria-label="Close setup guide" onClick={onClose}>
          <icons.close size={16} stroke={1.8} />
        </button>
      </header>
      <div className="checklist-progress">
        <span className="checklist-track">
          <i style={{ "--share": done.size / total } as CSSProperties} />
        </span>
        <span>
          {done.size}/{total}
        </span>
      </div>
      <div className="checklist-groups">
        {guide.map((group) => (
          <div key={group.title} className="checklist-group" data-open={group === expanded || undefined} data-done={finished(group, done) || undefined}>
            <button type="button" className="checklist-group-head" aria-expanded={group === expanded} onClick={() => setExpanded(group === expanded ? undefined : group)}>
              <span className="strike">{group.title}</span>
              {group === expanded ? <icons.caretUp /> : <icons.caretDown />}
            </button>
            <div className="checklist-body" inert={group !== expanded}>
              <ul>
                {group.tasks.map((task, index) => {
                  const locked = isLocked(group, index, done);
                  return (
                    <li key={task}>
                      <button type="button" className="task" role="checkbox" aria-checked={done.has(task)} data-done={done.has(task) || undefined} disabled={locked} onClick={() => toggle(group, task)}>
                        <span className="task-mark">
                          <TaskMark state={done.has(task) ? "done" : locked ? "locked" : "open"} />
                        </span>
                        <span className="strike">{task}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function TaskMark({ state }: { state: "done" | "locked" | "open" }) {
  if (state === "open") return null;
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden>
      {state === "done" ? (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path className="task-check" d="m5.2 8.3 1.9 1.9 3.7-4" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2.3 1.78" />
      )}
    </svg>
  );
}
