import { useEffect, useRef, type ReactNode } from "react";
import { FindBar } from "../../../kit/FindBar";
import { findOf, startFind, stepFind, useFinds, whileTalkShows } from "../../../state/chatFind";
import { toField } from "../../../state/fieldFocus";
import { looking, readingAt, type Looking } from "./looking";
import "./find.css";

/** The talk, and ⌘F over it. Until it is asked for there is nothing of it but the way to ask. */
export function Find({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const open = useFinds((finds) => finds[sessionId] !== undefined);
  /** What had the keys before the bar. */
  const back = useRef<Element | null>(null);

  useEffect(
    () =>
      whileTalkShows(sessionId, () => {
        const at = document.activeElement;
        if (!findOf(sessionId)) back.current = at;
        startFind(sessionId, chosenIn(place.current!), () => readingAt(sessionId, place.current!));
      }),
    [sessionId],
  );
  const giveBack = () => {
    const to = back.current;
    if (to instanceof HTMLElement && to !== document.body && to.isConnected && to.closest("[role=tabpanel]")) to.focus({ preventScroll: true });
    else toField(sessionId);
  };

  return (
    <div ref={place} data-finding={open || undefined} className="chat-body relative flex min-h-0 flex-1 flex-col">
      {children}
      {open && <Bar sessionId={sessionId} onClosed={giveBack} />}
    </div>
  );
}

function Bar({ sessionId, onClosed }: { sessionId: string; onClosed: () => void }) {
  const { query, asked, hits, at } = useFinds((finds) => finds[sessionId]!);
  const place = useRef<HTMLSpanElement>(null);
  const look = useRef<Looking | null>(null);
  useEffect(() => {
    const now = (look.current = looking(sessionId, place.current!.parentElement!));
    return now.stop;
  }, [sessionId]);
  // The one shown may have gone since: then it is between two, and the one before it says where.
  const index = hits && at !== null ? hits.findLastIndex((pos) => pos <= at) : -1;
  return (
    <>
      <span ref={place} hidden />
      <FindBar
        label="Find in chat"
        query={query}
        found={hits && { at: Math.max(1, index + 1), count: hits.length }}
        asked={asked}
        onQuery={(query) => look.current?.find(query)}
        onStep={(by) => stepFind(sessionId, by)}
        onClose={() => {
          look.current?.close();
          onClosed();
        }}
      />
    </>
  );
}

/** A few words that are selected in the talk are what is looked for. */
function chosenIn(place: HTMLElement): string {
  const chosen = getSelection();
  const words = chosen?.toString().trim() ?? "";
  return place.contains(chosen?.anchorNode ?? null) && !words.includes("\n") ? words : "";
}
