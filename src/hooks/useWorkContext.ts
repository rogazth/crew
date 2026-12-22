import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { client } from "../lib/client";
import { envOf, homeEnvOf, linkOf, LOCAL, machineOfSession, showOn } from "../lib/client/registry";
import type { SessionCreated } from "../lib/protocol";
import { tabPlace } from "../lib/strips";
import type { PlaceOf } from "../lib/tabGroups";
import { envOfTab } from "../lib/tabMachine";
import { sessionTabId } from "../lib/tabs";
import type { Session, Workspace } from "../lib/types";
import { placePath, sessionPath, unlistedWorktrees } from "../lib/worktrees";
import { answers, useEnvOf } from "./useEnvLinks";
import { useTabs } from "./useTabs";
import { useWorktrees } from "./useWorktrees";

/**
 * Where you are working: the workspace, the worktree inside it, and the tab
 * strip that goes with them. One strip holds the whole workspace's tabs, and
 * the tab on screen says which worktree you are in; no worktree is chosen
 * apart from it. With no tab up, the start screen's place does, else the main
 * checkout. The tab says the machine too: folders and worktrees are that one's.
 */
export function useWorkContext(
  workspace: Workspace | null,
  sessions: Session[],
  everywhere: { workspaces: Workspace[]; sessions: Session[] },
) {
  const worktrees = useWorktrees(workspace);
  const context = workspace?.id ?? null;
  const envId = useEnvOf(context);
  // A path means what it says only on the machine worked on: a session of another one has no place in this list.
  const onThis = useCallback((session: Session) => (machineOfSession(session.id) ?? envId) === envId, [envId]);
  // With worktrees to tell apart, each tab names its own, for the pane's worktree line.
  const { known, list } = worktrees;
  const tabPlaceOf = useMemo<PlaceOf | null>(
    () =>
      workspace && known && list.length > 1
        ? (tab) => (envOfTab(tab, workspace.id) === envId ? tabPlace(tab, workspace, list, sessions) : null)
        : null,
    [envId, known, list, sessions, workspace],
  );
  const tabs = useTabs(context, tabPlaceOf);

  // A session whose worktree git no longer lists works in the main checkout;
  // until git answers, its worktree is taken at its word.
  const listed = worktrees.known ? worktrees.list : null;
  const pathOf = useCallback(
    (session: Session) => (workspace && onThis(session) ? sessionPath(session, workspace, listed) : null),
    [listed, onThis, workspace],
  );
  // A worktree an agent made shows up as a session in it first; git is asked
  // again once per new one, not on every render.
  const unlisted = workspace && listed ? unlistedWorktrees(sessions.filter(onThis), workspace, listed) : "";
  const { refresh: rereadGit } = worktrees;
  useEffect(() => {
    if (unlisted) rereadGit();
  }, [unlisted, rereadGit]);

  /** The same for a worktree of any workspace and machine, a session's or a strip's; only the ones worked on now are known. */
  const placeOf = useCallback(
    (worktree: string | null, of: Workspace, on: string) =>
      placePath(worktree, of, of.id === workspace?.id && on === envId ? listed : null),
    [envId, listed, workspace?.id],
  );

  // The tab on screen names the worktree; one with no place (a page, a bot's tab) is the main checkout's.
  const onScreen = tabs.active && workspace ? tabPlace(tabs.active, workspace, list, sessions) : null;
  /** The worktree the start screen starts in, and its machine, when it was asked for one; it lasts until a tab comes up. */
  const [startAt, setStartAt] = useState<{ path: string; envId: string } | null>(null);
  const setStartIn = useCallback((path: string | null) => setStartAt(path === null ? null : { path, envId }), [envId]);
  const tabUp = tabs.active !== null;
  useEffect(() => {
    if (tabUp) setStartAt(null);
  }, [tabUp]);
  useEffect(() => setStartAt(null), [context]);
  const here = onScreen ?? (tabUp ? null : (startAt?.path ?? null));

  // Before the paint: the row, the worktrees and the files that go with a tab are its machine's.
  const shownOn = !context ? null : tabs.active ? envOfTab(tabs.active, context) : (startAt?.envId ?? null);
  const stripReady = tabs.ready;
  useLayoutEffect(() => {
    if (context && stripReady) showOn(context, shownOn);
  }, [context, shownOn, stripReady]);

  const current = list.find((tree) => tree.path === here) ?? worktrees.main;

  const latest = useRef({ tabs, everywhere });
  useEffect(() => {
    latest.current = { tabs, everywhere };
  });

  // A session handed to the user (`start_session`) joins its
  // workspace's strip behind whatever is on screen, and works on its prompt out of
  // sight: the window stays where it was.
  useEffect(() => {
    const unsubscribe = client.on("session-created", (payload) => {
      const { session, open } = payload as SessionCreated;
      const { tabs, everywhere } = latest.current;
      const of = everywhere.workspaces.find((ws) => ws.id === session.workspaceId);
      if (!open || !of) return;
      tabs.adopt(of.id, {
        id: sessionTabId(session.id),
        kind: "session",
        sessionId: session.id,
      });
    });
    return () => unsubscribe();
  }, []);

  const placeIn = current && !current.main ? current.path : null;
  /** Where what is made now goes: beside what is on screen, or on the workspace's usual machine while that one is off. */
  const startsOn = useCallback((): { envId: string; worktree: string | null } => {
    if (!context) return { envId: LOCAL, worktree: null };
    const on = envOf(context);
    const usual = homeEnvOf(context);
    if (on === usual || on === LOCAL || answers(linkOf(on))) return { envId: on, worktree: placeIn };
    return { envId: usual, worktree: null };
  }, [context, placeIn]);

  return {
    worktrees,
    tabs,
    current,
    startsOn,
    /** What a new session stores as its worktree: null for the main checkout. */
    placeIn,
    setStartIn,
    pathOf,
    placeOf,
    tabPlaceOf,
  };
}
