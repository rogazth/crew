import { useCallback, useEffect, useRef } from "react";
import { onNotificationClick } from "../lib/host";
import { markSeen, setVisibleSession } from "../lib/notifications";
import type { NotificationTarget } from "../lib/notify";
import type { Session } from "../lib/types";

type Deps = {
  /** Every workspace's sessions this window has listed. */
  sessions: Session[];
  activeWorkspaceId: string | null;
  /** The session whose tab is on screen, with no page over it. */
  visibleSessionId: string | null;
  activate: (workspaceId: string) => void;
  /** The workspace on screen has its tab strip, so a session can open in it. */
  stripReady: boolean;
  openSession: (session: Session) => void;
  closePage: () => void;
};

/**
 * Where a notification leads. A click on a banner, or Open on a toast, brings
 * up its session; one in another workspace waits for that workspace to show
 * and its sessions to arrive, then opens. Also tells the dispatcher which
 * session is on screen, since news of it is already in front of the user,
 * and its banners can come down.
 */
export function useNotificationTarget({
  sessions,
  activeWorkspaceId,
  visibleSessionId,
  activate,
  stripReady,
  openSession,
  closePage,
}: Deps) {
  const pending = useRef<{ target: NotificationTarget; activated: boolean } | null>(null);

  useEffect(() => setVisibleSession(visibleSessionId), [visibleSessionId]);
  // Back in front on the session a banner was about.
  useEffect(() => {
    window.addEventListener("focus", markSeen);
    return () => window.removeEventListener("focus", markSeen);
  }, []);

  const settle = useCallback(() => {
    const held = pending.current;
    // Before the workspaces load there is none on screen, and theirs would override an activate.
    if (!held || !activeWorkspaceId) return;
    const { workspaceId, sessionId } = held.target;
    if (workspaceId !== activeWorkspaceId) {
      // Once: the user switching workspaces meanwhile is not fought.
      if (!held.activated) {
        held.activated = true;
        activate(workspaceId);
      }
      return;
    }
    const session = sessions.find((row) => row.id === sessionId);
    if (!session || !stripReady) return;
    pending.current = null;
    openSession(session);
  }, [activate, activeWorkspaceId, openSession, sessions, stripReady]);

  useEffect(settle, [settle]);

  const open = useCallback(
    (target: NotificationTarget) => {
      closePage();
      pending.current = { target, activated: false };
      settle();
    },
    [closePage, settle],
  );

  // Listening once: each new listener asks main for a click that is waiting.
  const latest = useRef(open);
  useEffect(() => {
    latest.current = open;
  }, [open]);
  useEffect(() => onNotificationClick((target) => target && latest.current(target)), []);

  return open;
}
