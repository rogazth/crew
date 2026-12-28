import { useEffect, useRef, useState } from "react";
import { onScreen } from "../../kit/onScreen";
import { shortTime } from "../../lib/time";
import { Spinner } from "../../kit/Signal";
import { isArriving } from "../../state/arriving";
import { BotFace } from "../../state/BotFace";
import { useSessions } from "../../state/sessions";
import { useChat } from "../../state/transcripts";
import { TalkLight } from "./TalkLight";
import { startedAt } from "./turn";

/** Between something said and what comes next there is often no time at all: a line there would come and go. */
const SOON_MS = 300;

/** It works, and nothing says so yet. Its line is where the next row will be, which takes its place. */
export function Working({ sessionId }: { sessionId: string }) {
  const silent = useChat(sessionId, (chat) => chat.silent);
  return silent ? <Line sessionId={sessionId} /> : null;
}

function Line({ sessionId }: { sessionId: string }) {
  // Its face comes from the dialog it was made in: there has to be a place for it.
  const [late, setLate] = useState(() => isArriving(sessionId));
  const first = useChat(sessionId, (chat) => chat.row.get(chat.rows.at(-1) ?? "")?.by !== "agent");
  const since = useChat(sessionId, startedAt);
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SOON_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!late) return null;
  return (
    <div className="talk-row" data-by="agent" data-gap={first ? "far" : "near"}>
      <div className="talk-work">
        <Spinner />
        <TalkLight>Working</TalkLight>
        <Since at={since} />
      </div>
      {bot && first && (
        <span className="talk-face">
          <BotFace sessionId={sessionId} size={22} />
        </span>
      )}
    </div>
  );
}

/** Before this it goes without saying. */
const SAID_FROM_MS = 5000;

/** How long it has been at it. Each second changes a text and draws nothing else, and only while it is on screen. */
export function Since({ at }: { at: number | undefined }) {
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // A machine's clock may be ahead of this one's.
    const from = Math.min(at ?? Infinity, Date.now());
    const say = () => {
      const ms = Date.now() - from;
      place.current!.textContent = ms < SAID_FROM_MS ? "" : shortTime(ms);
    };
    return onScreen(place.current!, () => {
      say();
      const timer = setInterval(say, 1000);
      return () => clearInterval(timer);
    });
  }, [at]);
  return <span ref={place} className="flex-none text-t3 tabular-nums" />;
}
