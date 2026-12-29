import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { fontsNow, onFonts } from "../../kit/textWidth";
import { overList, scrollerOf, showAt, useRows } from "../../kit/useRows";
import { firstOf, isBare, rowsIn, type SearchRow } from "../../lib/searchRows";
import { ALL, changeLook, downOf, HERE, isSettled, isShort, keepDown, lookFor, lookOf, moreMessages, searchAgain, useSearch, useSeveralWorkspaces } from "../../state/search";
import type { TabSide } from "../../state/tabs";
import { LEAST, place } from "./geometry";
import { Looking } from "./Looking";
import { openRow } from "./open";
import { ResultRow } from "./ResultRow";
import type { ChatMark } from "./Search";

/** The next page of messages is asked for this many rows before the last one. */
const AHEAD = 60;
/** What is lit stays clear of where the list fades (`data-fade`). */
const FADE = 14;
const picks = (row: SearchRow | undefined) => row !== undefined && row.is !== "head";

/** How wide the list was on each side: come back to, its rows are where they were from the first. */
const widths: Record<TabSide, number> = { middle: 720, right: 320 };

/** Where the list is, and as wide as it is comfortable to read. */
const COLUMN = "mx-auto max-w-(--column-width) px-4 @min-[560px]:px-8";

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
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(widths[side]);
  // Read for what it says has changed: what is measured is another.
  useSyncExternalStore(onFonts, fontsNow);
  const { tops, heights, lines, cards } = place(rows, wide);
  const { watch, from, to } = useRows(rows.length, LEAST, downOf(workspaceId), tops);
  useLayoutEffect(() => {
    const read = () => setWide((widths[side] = list.current!.clientWidth));
    read();
    const sized = new ResizeObserver(read);
    sized.observe(list.current!);
    return () => sized.disconnect();
  }, [side]);
  // Wider or narrower, what is at the top of the list stays there.
  const laid = useRef({ wide, tops });
  useLayoutEffect(() => {
    const before = laid.current;
    laid.current = { wide, tops };
    const view = scrollerOf(box.current!);
    if (before.wide === wide || before.tops.length !== tops.length || view.scrollTop === 0) return;
    const down = view.scrollTop - overList(box.current!);
    const first = before.tops.findLastIndex((top) => top <= down);
    if (first >= 0) view.scrollTop += tops[first]! - before.tops[first]!;
  });
  const id = `search-${side}`;

  useEffect(() => {
    const view = scrollerOf(box.current!);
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
    scrollerOf(box.current!).scrollTop = 0;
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
        showAt(box.current!, tops[next]! - FADE, heights[next]! + 2 * FADE);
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
      data-fade
      className="lines"
    >
      <div role="none" className={COLUMN}>
        <div ref={list} role="none" className="relative max-w-180 [--inset:4px]" style={rows.length > 0 ? { height: tops.at(-1), marginBottom: 24 } : undefined}>
          {cards.map(({ key, top, height }) => top < tops[to]! && top + height > (tops[from] ?? 0) && <div key={key} role="presentation" className="absolute inset-x-0 top-0 rounded-r3 bg-card shadow-lift" style={{ transform: `translateY(${top}px)`, height }} />)}
          {rows.slice(from, to).map((row, index) => {
            const nth = from + index;
            const before = rows[nth - 1];
            return (
              <ResultRow
                key={row.key}
                id={`${id}-${nth}`}
                row={row}
                lit={nth === at}
                top={tops[nth]!}
                height={heights[nth]!}
                lines={lines[nth]!}
                parted={before !== undefined && nth !== at && nth - 1 !== at && ((row.is === "said" && before.is === "said") || (isBare(row) && isBare(before)))}
                Mark={Mark}
                onLight={() => changeLook(workspaceId, { lit: row.key })}
                onPress={(twice) => openRow(workspaceId, side, row, twice)}
              />
            );
          })}
        </div>
      </div>
      {rows.length === 0 && <Nothing workspaceId={workspaceId} />}
    </div>
  );
}

/** Why there is nothing to see: one line. */
function Nothing({ workspaceId }: { workspaceId: string }) {
  const here = useSearch((state) => lookOf(state, workspaceId).scope === HERE);
  const says = useSearch((state) => {
    const look = lookOf(state, workspaceId);
    if (!look.text.trim()) return "empty";
    if (look.busy || look.landed?.more || !isSettled(look)) return "searching";
    if (look.landed?.problem) return look.landed.problem;
    if (look.failed.length > 0) return "failed";
    return isShort(look.text) ? "short" : "none";
  });
  const wider = useSeveralWorkspaces() && here;
  if (says === "empty") return <Nil says="Nothing searched yet" />;
  if (says === "searching")
    return (
      <div role="status" aria-label="Searching" className={COLUMN}>
        <Looking />
      </div>
    );
  if (says === "failed")
    return (
      <Nil says="Could not search">
        <Button onClick={() => searchAgain(workspaceId)}>
          Try again
        </Button>
      </Nil>
    );
  if (says === "short") return <Nil says="Write one more letter" />;
  return (
    <Nil says={says === "none" ? "Nothing found" : says}>
      {wider ? <Button onClick={() => lookFor(workspaceId, { scope: ALL }, true)}>Look in all workspaces</Button> : <Button onClick={() => lookFor(workspaceId, { text: "", scope: HERE }, true)}>Clear the search</Button>}
    </Nil>
  );
}

const Nil = ({ says, children }: { says: string; children?: ReactNode }) => (
  <div role="status" className="flex h-full flex-col">
    <Empty lead={<Icon name="search" size={20} />} title={says}>
      {children}
    </Empty>
  </div>
);
