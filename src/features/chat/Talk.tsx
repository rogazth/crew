import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { sayWordsShown } from "../../kit/ahead";
import { IconButton } from "../../kit/IconButton";
import { MarkdownWeb } from "../../kit/markdownWeb";
import { useTap } from "../../kit/useTap";
import { matches, PHONE } from "../../lib/media";
import { askersOf, passesOn } from "../../state/arrange";
import { useAccess } from "../../state/browserAccess";
import { useMateAnswers } from "../../state/mateAsks";
import { useSessions } from "../../state/sessions";
import { chatOf, keepPlace, loadNewer, loadOlder, placeOf, showEnd, useChat } from "../../state/transcripts";
import { AskSelected } from "./AskSelected";
import { Outbox } from "./Outbox";
import { Find } from "./find/Find";
import { further, LAST, opening, STEP, within } from "./range";
import { followScroll, type Scroll } from "./scroll";
import { TalkRow } from "./TalkRow";
import { Working } from "./Working";

/** Leave to use the person's browser is not in the transcript, and comes with the first that is asked for. */
const BrowserAsks = lazy(() => import("./ask/BrowserAsks"));
const BrowserEnds = lazy(() => import("./ask/BrowserAsks").then(({ BrowserEnds }) => ({ default: BrowserEnds })));

/** So does what its subagents need of the person. */
const MateAsks = lazy(() => import("./ask/MateAsks"));
const MateEnds = lazy(() => import("./ask/MateAsks").then(({ MateEnds }) => ({ default: MateEnds })));

/**
 * The talk itself, in the place that scrolls. It draws a stretch of the rows, that gets longer as the reader comes near an end of it, and
 * asks for older ones when it runs out: going back to a chat draws a few screens, however much of it was read.
 */
export function Talk({ sessionId }: { sessionId: string }) {
  // Somewhere else in the chat is another start, as when it opens.
  const visit = useChat(sessionId, (chat) => chat.visit);
  return (
    <Find sessionId={sessionId}>
      <MarkdownWeb value>
        <Stretch key={visit} sessionId={sessionId} visit={visit} />
      </MarkdownWeb>
    </Find>
  );
}

function Stretch({ sessionId, visit }: { sessionId: string; visit: number }) {
  const rows = useChat(sessionId, (chat) => chat.rows);
  const later = useChat(sessionId, (chat) => chat.later);
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const asked = useAccess((state) => state.asks.some(({ chats }) => chats.includes(sessionId)));
  const ends = useAccess((state) => state.ends[sessionId]);
  const mates = useSessions(useShallow((state) => askersOf(state.rows, sessionId).filter((id) => id !== sessionId && passesOn(state.rows[id]!))));
  const answered = useMateAnswers((state) => state[sessionId]);
  const [range, setRange] = useState(() => opening(rows, placeOf(sessionId)?.row ?? null, later));
  const [away, setAway] = useState(false);
  // With older ones to come over them, few words are at the foot, where they will be then. A chat that is all here starts at the top.
  const [low] = useState(() => chatOf(sessionId).more);
  const scroll = useRef<Scroll | null>(null);
  const place = useRef<HTMLDivElement | null>(null);

  const drawn = within(rows, range);
  // The page was read again and does not reach what was drawn: from the end, then.
  if (!drawn) setRange(opening(rows, null, later));

  const start = (view: HTMLDivElement | null) => {
    const phone = matches(PHONE);
    const heard = {
      away: setAway,
      more: () => {
        const { rows, more } = chatOf(sessionId);
        return more || view!.querySelector<HTMLElement>("[data-row]")?.dataset.row !== rows[0];
      },
      near: (side: "top" | "end") => {
        const { rows, later } = chatOf(sessionId);
        setRange((range) => further(rows, range, side, later));
        const drawn = view!.querySelectorAll<HTMLElement>("[data-row]");
        const edge = drawn[side === "top" ? 0 : drawn.length - 1]?.dataset.row;
        // On a phone, before they run out: a finger is over them sooner than the ones before come through its network.
        if (side === "top" && (edge === undefined || rows.indexOf(edge) <= (phone ? 2 * STEP : 0))) void loadOlder(sessionId);
        if (side === "end" && later && edge === rows.at(-1)) void loadNewer(sessionId);
      },
    };
    const scroller = followScroll(view!, placeOf(sessionId), heard, phone);
    scroll.current = scroller;
    place.current = view;
    return () => {
      if (chatOf(sessionId).visit === visit) keepPlace(sessionId, scroller.place());
      scroller.stop();
      scroll.current = null;
    };
  };

  useLayoutEffect(() => {
    scroll.current?.settle();
    const { scrollHeight, clientHeight } = place.current!;
    // A screen that is not full gets more of those there are before it is painted.
    if (clientHeight > 0 && scrollHeight <= clientHeight) setRange((range) => further(rows, range, "top", later));
  }, [rows, range, later]);
  useEffect(sayWordsShown, []);
  // More rows, or more of them drawn, may still not be enough to scroll through.
  useEffect(() => scroll.current?.look(), [rows, range]);

  // Asked to, or as the person says something, which is what they look at next, wherever they were.
  const toEnd = useEffectEvent(() => {
    setRange((range) => (range.to === null ? range : opening(rows, null)));
    scroll.current?.toEnd();
  });
  const ending = useChat(sessionId, (chat) => chat.ending);
  const last = later ? null : rows.at(-1);
  const mine = useChat(sessionId, (chat) => last != null && chat.row.get(last)?.by === "me");
  const seen = useRef({ ending, last });
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { ending, last };
    if (ending !== before.ending || (mine && before.last !== null && last !== before.last)) toEnd();
  }, [ending, mine, last]);

  const atEnd = !later && range.to === null;
  const tapEnd = useTap(() => showEnd(sessionId));
  // The chat's last rows are always laid out. The rest say that they are far: counting them in the CSS would style every row each time one comes.
  const near = (drawn?.length ?? 0) - LAST;
  return (
    <div className="talk" data-bot={bot || undefined}>
      <div ref={start} className="talk-view" data-fade role="log" aria-label="Conversation" tabIndex={0}>
        <div className={`talk-rows ${low ? "min-h-full content-end" : ""}`} data-ends={atEnd || undefined}>
          {drawn?.map((id, at) => (
            <TalkRow key={id} sessionId={sessionId} id={id} far={!atEnd || at < near}>
              {ends?.some(({ after }) => after[sessionId] === id) && (
                <Suspense>
                  <BrowserEnds sessionId={sessionId} row={id} />
                </Suspense>
              )}
              {answered?.some(({ after }) => after === id) && (
                <Suspense>
                  <MateEnds sessionId={sessionId} row={id} />
                </Suspense>
              )}
            </TalkRow>
          ))}
          {atEnd && (
            <Outbox sessionId={sessionId}>
              {asked ? (
                <Suspense>
                  <BrowserAsks sessionId={sessionId} />
                </Suspense>
              ) : (
                <Working sessionId={sessionId} />
              )}
              {mates.length > 0 && (
                <Suspense>
                  <MateAsks sessionId={sessionId} ids={mates} />
                </Suspense>
              )}
            </Outbox>
          )}
        </div>
      </div>
      <IconButton icon="to-end" label="Go to the end" className="talk-end absolute" data-on={away || !atEnd || undefined} inert={!away && atEnd} {...tapEnd} />
      <AskSelected sessionId={sessionId} />
    </div>
  );
}
