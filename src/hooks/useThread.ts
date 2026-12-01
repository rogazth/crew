import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { load, loadEarlier, read, subscribe, type ThreadSnapshot } from "../lib/transcript";

const IDLE = () => {};

/**
 * A live view of one session's transcript. The runtime owns it; this only watches.
 *
 * A chat out of sight (`live` false) keeps the snapshot it last drew and is not
 * woken by the turns that stream behind it: nobody sees those rows, and redrawing
 * a long thread per frame for each hidden chat is what makes a day of tabs heavy.
 * Watching again is a new subscription, which reads what the thread holds by then.
 */
export function useThread(sessionId: string, live = true) {
  useEffect(() => {
    void load(sessionId);
  }, [sessionId]);
  const drawn = useRef<{ id: string; snapshot: ThreadSnapshot } | null>(null);
  const watch = useCallback((listener: () => void) => (live ? subscribe(sessionId, listener) : IDLE), [sessionId, live]);
  const thread = useSyncExternalStore(watch, () => {
    if (live || drawn.current?.id !== sessionId) drawn.current = { id: sessionId, snapshot: read(sessionId) };
    return drawn.current.snapshot;
  });
  const earlier = useCallback(() => void loadEarlier(sessionId), [sessionId]);
  return { ...thread, loadEarlier: earlier };
}
