import { useEffect, useRef } from "react";
import * as api from "../lib/api";
import { unseen } from "../lib/letters";
import type { Session } from "../lib/types";

/**
 * The session on screen is read up to where it got: a handoff's unread dot,
 * a failed child's dot on its bot, and the child's own failure, go once it is opened. The daemon moves
 * the mark and every window hears `session-updated`; one call per position.
 */
export function useMarkSeen(sessions: readonly Session[], visibleId: string | null) {
  const session = visibleId ? sessions.find((row) => row.id === visibleId) : undefined;
  const pending = session && unseen(session) ? `${session.id}:${session.cursor ?? 0}` : null;
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!pending || sent.current === pending) return;
    sent.current = pending;
    const [id, cursor] = pending.split(":");
    void api.markSessionSeen(id!, Number(cursor)).catch(() => {
      sent.current = null;
    });
  }, [pending]);

  // A finished or failed turn is news until looked at; a subagent opened beside its parent's chat
  // is never the foreground tab, so its failure is cleared here or it stays red for good.
  const settled = session && (session.status === "error" || session.status === "done") ? `${session.id}:${session.status}` : null;
  const cleared = useRef<string | null>(null);
  useEffect(() => {
    if (!settled || cleared.current === settled) return;
    cleared.current = settled;
    void api.markSessionRead(settled.split(":")[0]!).catch(() => {
      cleared.current = null;
    });
  }, [settled]);
}
