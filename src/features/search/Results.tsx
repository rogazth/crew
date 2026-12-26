import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { FOUND_ROW as ROW } from "../../kit/FoundRows";
import { showRow, useRows } from "../../kit/useRows";
import { firstOf, rowsIn, type SearchRow } from "../../lib/searchRows";
import { changeLook, downOf, isSettled, isShort, keepDown, lookFor, lookOf, moreMessages, searchAgain, useSearch } from "../../state/search";
import type { TabSide } from "../../state/tabs";
import { openRow } from "./open";
import { ResultRow } from "./ResultRow";
import type { ChatMark } from "./Search";

/** The next page of messages is asked for this many rows before the last one. */
const AHEAD = 60;
const picks = (row: SearchRow | undefined) => row !== undefined && row.is !== "head";

type ResultsProps = { workspaceId: string; side: TabSide; Mark: ChatMark; field: () => HTMLInputElement | null };

/** What was found, by what it belongs to. The keys stay in the field, and one row is lit. */
export function Results({ workspaceId, side, Mark, field }: ResultsProps) {
  const landed = useSearch((state) => lookOf(state, workspaceId).landed);
  const kind = useSearch((state) => lookOf(state, workspaceId).kind);
  const opened = useSearch((state) => lookOf(state, workspaceId).open);
  const lit = useSearch((state) => lookOf(state, workspaceId).lit);
  const rows = rowsIn(landed?.sections ?? [], kind, opened, landed?.parted ?? false);
  const chosen = lit === null ? -1 : rows.findIndex(({ key }) => key === lit);
  const at = chosen < 0 ? firstOf(rows) : chosen;
  const { watch, from, to } = useRows(rows.length, ROW, downOf(workspaceId));
  const box = useRef<HTMLDivElement>(null);
  const id = `search-${side}`;

  useEffect(() => {
    const view = box.current!;
    const keep = () => keepDown(workspaceId, view.scrollTop);
    view.addEventListener("scroll", keep, { passive: true });
    return () => view.removeEventListener("scroll", keep);
  }, [workspaceId]);
  // Another search, or another kind, starts from its top.
  const nth = landed?.nth;
  const seen = useRef({ nth, kind });
  useEffect(() => {
    if (seen.current.nth === nth && seen.current.kind === kind) return;
    seen.current = { nth, kind };
    box.current!.scrollTop = 0;
  }, [nth, kind]);

  // Messages are the end of the list only when they are all there is in it.
  const reads = landed?.more === true && kind !== "files" && rows.at(-1)?.is !== "all" && rows.at(-1)?.is !== "line" && rows.at(-1)?.is !== "file" && to > rows.length - AHEAD;
  useEffect(() => {
    if (reads) moreMessages(workspaceId);
  }, [reads, landed, workspaceId]);

  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by) {
      let next = at + by;
      while (rows[next] && !picks(rows[next])) next += by;
      if (rows[next]) {
        changeLook(workspaceId, { lit: rows[next]!.key });
        showRow(box.current!, next, ROW);
      }
    } else if (event.key === "Enter") {
      // What is there answers to the words before: now is when these are asked for.
      if (!isSettled(lookOf(useSearch.getState(), workspaceId))) lookFor(workspaceId, {}, true);
      else if (rows[at]) openRow(workspaceId, side, rows[at], false);
    } else return;
    event.preventDefault();
  });
  const take = useEffectEvent(field);
  useEffect(() => {
    const input = take();
    const hear = (event: KeyboardEvent) => press(event);
    input?.addEventListener("keydown", hear);
    return () => input?.removeEventListener("keydown", hear);
  }, []);
  useEffect(() => {
    if (at >= 0) take()?.setAttribute("aria-activedescendant", `${id}-${at}`);
    else take()?.removeAttribute("aria-activedescendant");
  }, [id, at]);

  return (
    <div
      ref={(element) => {
        box.current = element;
        return watch(element);
      }}
      id={id}
      role="listbox"
      aria-label="Found"
      className="lines"
    >
      <div role="none" className="relative mb-6" style={{ height: rows.length * ROW }}>
        {rows.slice(from, to).map((row, index) => (
          <ResultRow key={row.key} id={`${id}-${from + index}`} row={row} lit={from + index === at} top={(from + index) * ROW} Mark={Mark} onPress={(twice) => openRow(workspaceId, side, row, twice)} />
        ))}
      </div>
      {rows.length === 0 && <Nothing workspaceId={workspaceId} />}
    </div>
  );
}

/** Why there is nothing to see: one line. */
function Nothing({ workspaceId }: { workspaceId: string }) {
  const says = useSearch((state) => {
    const look = lookOf(state, workspaceId);
    if (!look.text.trim()) return "empty";
    if (look.busy || look.landed?.more || !isSettled(look)) return "searching";
    if (look.landed?.problem) return look.landed.problem;
    if (look.failed.length > 0) return "failed";
    return isShort(look.text) ? "short" : "none";
  });
  // The field says what it is for.
  if (says === "empty") return null;
  if (says === "searching") return <Line className="transition-opacity delay-200 duration-150 starting:opacity-0">Searching</Line>;
  if (says === "failed")
    return (
      <Line>
        Could not search
        <Button small onClick={() => searchAgain(workspaceId)}>
          Try again
        </Button>
      </Line>
    );
  return <Line>{says === "short" ? "Write one more letter" : says === "none" ? "Nothing found" : says}</Line>;
}

const Line = ({ className, children }: { className?: string; children: ReactNode }) => (
  <p role="status" className={`absolute inset-x-0 top-1.5 flex items-center gap-3 px-4 text-t3 ${className ?? ""}`}>
    {children}
  </p>
);
