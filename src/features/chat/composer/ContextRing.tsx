import { Popover } from "@base-ui/react/popover";
import { useEffect, useRef } from "react";
import { POPUP } from "../../../kit/popup";
import { Ring } from "../../../kit/Ring";
import { readingSaid, usedShare } from "../../../lib/context";
import { useContexts, watchContext } from "../../../state/context";
import { readRoom } from "../../../state/contextRoom";
import { ContextCard } from "./ContextCard";

/** How full the chat's context is. Its room is there before it is: nothing beside it moves when the first reading comes. */
export function ContextRing({ sessionId, off }: { sessionId: string; off: boolean }) {
  const reading = useContexts((state) => state[sessionId]);
  const share = reading ? usedShare(reading) : null;
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => watchContext(sessionId), [sessionId]);
  return (
    <span className={`size-7 flex-none transition-opacity duration-150 ${share === null ? "opacity-0" : ""}`}>
      {reading && share !== null && (
        <Popover.Root>
          <Popover.Trigger
            aria-label={readingSaid(reading)}
            title={readingSaid(reading)}
            onPointerEnter={() => readRoom(sessionId)}
            onFocus={() => readRoom(sessionId)}
            className="no-drag grid size-7 place-items-center rounded-r2 text-quiet transition-colors duration-120 hover:bg-on hover:text-t1 aria-expanded:bg-on aria-expanded:text-t1"
          >
            <Ring size={16} filled={share} left={1 - share} className={`transition-opacity duration-150 ${reading.stale ? "opacity-50" : ""}`} />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner side="top" align="end" sideOffset={6} collisionPadding={8} className="no-drag z-40">
              {/* The keys start on what it says, not on what it does. */}
              <Popover.Popup ref={popup} initialFocus={popup} aria-label="Context window" className={`${POPUP} w-64 p-3.5! [--card:var(--raised)]`}>
                <ContextCard sessionId={sessionId} reading={reading} share={share} off={off} onCompact={() => popup.current?.focus()} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </span>
  );
}
