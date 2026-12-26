import type { ReactNode } from "react";
import { dayName } from "../../lib/time";
import { BotFace } from "../../state/BotFace";
import { useSessions } from "../../state/sessions";
import { useChat } from "../../state/transcripts";
import { AskRow } from "./AskRow";
import { LineRow } from "./LineRow";
import { SaidRow } from "./SaidRow";
import { StartedRow } from "./StartedRow";
import { WorkRow } from "./WorkRow";

/** A row of the talk. It reads what it is from the chat, so one that changes draws alone. `far`: it is laid out only near the screen. `children`: what goes under it that is none of the transcript's. */
export function TalkRow({ sessionId, id, far, children }: { sessionId: string; id: string; far: boolean; children?: ReactNode }) {
  const row = useChat(sessionId, (chat) => chat.row.get(id));
  // In a line that opens, what is marked is the one in it.
  const found = useChat(sessionId, (chat) => chat.found?.block === id && row?.kind !== "started" && !(row?.kind === "work" && row.steps.length > 1));
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  if (!row) return null;
  return (
    <div className="talk-row" data-row={id} data-by={row.by} data-gap={row.day === null ? row.gap : "day"} data-last={row.last || undefined} data-found={found || undefined} data-far={far || undefined}>
      {row.day !== null && <p className="talk-day">{dayName(row.day)}</p>}
      {row.kind === "said" && <SaidRow sessionId={sessionId} blockId={id} mine={row.by === "me"} bot={bot} />}
      {row.kind === "work" && <WorkRow sessionId={sessionId} row={row} />}
      {row.kind === "ask" && <AskRow sessionId={sessionId} blockId={id} callId={row.call} />}
      {row.kind === "started" && <StartedRow sessionId={sessionId} lines={row.lines} />}
      {row.kind === "line" && <LineRow sessionId={sessionId} blockId={id} />}
      {children}
      {bot && row.by === "agent" && row.last && (
        <span className="talk-face">
          <BotFace sessionId={sessionId} size={22} />
        </span>
      )}
    </div>
  );
}
