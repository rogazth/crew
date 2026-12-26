import { Button } from "../../../kit/Button";
import { Meter } from "../../../kit/Meter";
import { canCompact, newStartAt, tokenCount } from "../../../lib/context";
import type { ContextReading } from "../../../lib/protocol";
import { useCommands } from "../../../state/composerCommands";
import { compactNow, useCap, useCompacting } from "../../../state/contextRoom";
import { useSessions } from "../../../state/sessions";
import { useChat } from "../../../state/transcripts";

type ContextCardProps = { sessionId: string; reading: ContextReading; share: number; off: boolean; onCompact: () => void };

/** How much the chat holds of what fits, and what makes room: its provider compacts it, or, a bot's, it starts anew. */
export function ContextCard({ sessionId, reading, share, off, onCompact }: ContextCardProps) {
  const { used, window = 0, autoCompactAt, stale } = reading;
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const cap = useCap(sessionId);
  const working = useChat(sessionId, (chat) => chat.working);
  const compacting = useCompacting(sessionId);
  const compacts = useCommands((state) => canCompact(state[sessionId]));

  const end = bot ? cap && newStartAt(cap, reading) : autoCompactAt;
  const ends = end ? `${bot ? "Starts a new conversation" : "Compacts"} at ${tokenCount(end)}` : null;
  const said = compacting ? "Compacting" : stale ? "Counted before the last compaction" : ends;
  // What was just compacted has nothing to give until it is counted again.
  const offered = compacts && (compacting || !stale);
  return (
    <>
      <span className="text-label text-t2">Context window</span>
      <span className="mt-1.5 flex items-baseline gap-1.5 text-t3 tabular-nums">
        <strong className="text-dialog font-strong text-t1">{tokenCount(used)}</strong>
        of {tokenCount(window)} tokens
      </span>
      <Meter label="Used" filled={share} left={1 - share} mark={end ? Math.min(1, end / window) : undefined} className="mt-2.5 text-t2" />
      {(said || offered) && (
        <span className="mt-2.5 -mb-1 flex h-7 items-center justify-between gap-2 text-label text-t2">
          <span role="status">{said}</span>
          {offered && (
            <Button
              small
              busy={compacting}
              disabled={!compacting && (working || off)}
              className="-mr-1"
              onClick={() => {
                onCompact();
                compactNow(sessionId);
              }}
            >
              Compact now
            </Button>
          )}
        </span>
      )}
    </>
  );
}
