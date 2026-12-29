import { Popover } from "@base-ui/react/popover";
import { useEffect, useRef, useState } from "react";
import { DrawerHead } from "../../../kit/DrawerHead";
import { POPUP, placed } from "../../../kit/popup";
import { readingSaid, usedShare } from "../../../lib/context";
import { useContexts, watchContext } from "../../../state/context";
import { commandsOf } from "../../../state/composerCommands";
import { ContextCard } from "./ContextCard";
import { Gauge } from "./Gauge";

/** What is known as the chat opens is there with the rest of it; a first count that comes later opens its room. */
const LATE_MS = 800;

/** How full the chat's context is. Until it is known there is nothing of it, nor a place left empty: some providers never say. */
export function ContextRing({ sessionId, off }: { sessionId: string; off: boolean }) {
  const known = useContexts((state) => state[sessionId] !== undefined && usedShare(state[sessionId]) !== null);
  const [late, setLate] = useState(false);
  useEffect(() => watchContext(sessionId), [sessionId]);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LATE_MS);
    return () => clearTimeout(timer);
  }, []);
  return known && <Reading sessionId={sessionId} off={off} late={late} />;
}

function Reading({ sessionId, off, late }: { sessionId: string; off: boolean; late: boolean }) {
  const reading = useContexts((state) => state[sessionId])!;
  const share = usedShare(reading) ?? 0;
  const [opens] = useState(late);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <span className="write-context" data-late={opens || undefined}>
      <Popover.Root>
        <Popover.Trigger
          aria-label={readingSaid(reading)}
          data-tip={readingSaid(reading)}
          onPointerEnter={() => void commandsOf(sessionId)}
          onFocus={() => void commandsOf(sessionId)}
          className="no-drag grid size-7 place-items-center rounded-r2 text-quiet transition-colors duration-120 hover:bg-on hover:text-t1 aria-expanded:bg-on aria-expanded:text-t1"
        >
          <Gauge filled={share} className={`text-t2 transition-opacity duration-150 ${reading.stale ? "opacity-50" : ""}`} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner {...placed()} side="top" align="end" sideOffset={6} collisionPadding={8} className="no-drag z-40">
            {/* The keys start on what it says, not on what it does. */}
            <Popover.Popup ref={popup} initialFocus={popup} aria-label="Context window" className={`${POPUP} w-64 p-3.5! [--card:var(--raised)]`}>
              <DrawerHead />
              <ContextCard sessionId={sessionId} reading={reading} share={share} off={off} onCompact={() => popup.current?.focus()} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
}
