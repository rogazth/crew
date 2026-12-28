import { Button } from "../../../kit/Button";
import { Meter } from "../../../kit/Meter";
import { canCompact, tokenCount } from "../../../lib/context";
import type { ContextReading } from "../../../lib/protocol";
import { useCommands } from "../../../state/composerCommands";
import { compactNow, useCompacting } from "../../../state/contextRoom";
import { useChat } from "../../../state/transcripts";

type ContextCardProps = { sessionId: string; reading: ContextReading; share: number; off: boolean; onCompact: () => void };

/** How much the chat holds of what fits, and what makes room: its provider compacts it. */
export function ContextCard({ sessionId, reading, share, off, onCompact }: ContextCardProps) {
  const { used, window = 0, autoCompactAt, stale } = reading;
  const working = useChat(sessionId, (chat) => chat.working);
  const compacting = useCompacting(sessionId);
  const compacts = useCommands((state) => canCompact(state[sessionId]));

  const ends = autoCompactAt ? `Compacts at ${tokenCount(autoCompactAt)}` : null;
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
      <Meter label="Used" filled={share} left={1 - share} mark={autoCompactAt ? Math.min(1, autoCompactAt / window) : undefined} className="mt-2.5 text-t2" />
      {(said || offered) && (
        <span className="mt-2.5 flex h-7 items-center justify-between gap-2 text-label text-t2">
          <span role="status">{said}</span>
          {offered && (
            <Button
              small
              busy={compacting}
              disabled={!compacting && (working || off)}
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
