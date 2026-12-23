import { SlideShell } from "./chrome/SidebarSlide";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BotDialog } from "./chrome/BotDialog";
import { CommandPalette, type PaletteMode } from "./chrome/CommandPalette";
import { ConfirmDialog } from "./chrome/ConfirmDialog";
import { NewWorktreeDialog } from "./chrome/NewWorktreeDialog";
import { ShortcutsDialog } from "./chrome/ShortcutsDialog";
import { SidebarToggle } from "./chrome/SidebarToggle";
import { LinkRouter } from "./chrome/LinkRouter";
import { AppSidebar } from "./chrome/AppSidebar";
import { TabBar } from "./chrome/TabBar";
import { Explorer } from "./chrome/explorer/Explorer";
import { useBotSheet } from "./hooks/useBotSheet";
import { useAppCommands } from "./hooks/useAppCommands";
import { useBlankSessions } from "./hooks/useBlankSessions";
import { showFolder } from "./hooks/useFileTree";
import { useBrowserBridge } from "./hooks/useBrowserBridge";
import { useKeyOverrides, useLoadKeybindings } from "./hooks/useKeybindings";
import { useConfirmations } from "./hooks/useConfirmations";
import { useEnvironments } from "./hooks/useEnvironments";
import { useExplorer } from "./hooks/useExplorer";
import { useLaunch } from "./hooks/useLaunch";
import { useNavigation } from "./hooks/useNavigation";
import { useNotificationTarget } from "./hooks/useNotificationTarget";
import { useMarkSeen } from "./hooks/useMarkSeen";
import { useDockBadge } from "./hooks/useDockBadge";
import { drafts } from "./hooks/useDraft";
import { Toaster } from "./chrome/Toaster";
import { useExplorerRoot } from "./hooks/useExplorerRoot";
import { useProjectFiles } from "./hooks/useProjectFiles";
import { useSelectAllScope } from "./hooks/useSelectAllScope";
import { useSessions } from "./hooks/useSessions";
import { useSidebarWidth } from "./hooks/useSidebarWidth";
import { useWorkspaces } from "./hooks/useWorkspaces";
import { useWorkContext } from "./hooks/useWorkContext";
import { useChosenTrees } from "./hooks/useChosenTrees";
import * as api from "./lib/api";
import type { AttachedFile } from "./lib/blocks";
import { envOfTab } from "./lib/tabMachine";
import { sessionDraftKey, startDraftKey } from "./lib/drafts";
import { zoomApp } from "./lib/host";
import { isBlankTab, isTerminalTab, newBlankTab, newMachineTab, onMachine, paneId, sessionTabId, tabFile } from "./lib/tabs";
import { sessionFolder, sessionPath, throughLink, worktreeLabel } from "./lib/worktrees";
import { machineOfSession } from "./lib/client/registry";
import { LOCAL } from "./lib/client/route";
import { Pages } from "./surfaces/Pages";
import { useConnectorsAlert } from "./surfaces/settings/integrations/alert";
import { setProvidersEnv } from "./surfaces/settings/route";
import { requestJump } from "./surfaces/settings/ui";
import { usePages } from "./hooks/usePages";
import { useProcesses } from "./hooks/useProcesses";
import { liveRuns, startableIn } from "./lib/processes";
import { BlankTab, type BlankPick } from "./surfaces/BlankTab";
import { focusBlankTab } from "./lib/blankTabFocus";
import { ProcessTab } from "./surfaces/ProcessTab";
import { ServicesView, type Place } from "./surfaces/ServicesView";
import { showFailure } from "./lib/failure";
import { GLOBAL_KEYS } from "./lib/settingsEngine/defs";
import { onSettingSaveFailed, startSettings } from "./lib/settingsEngine/store";
import { boot } from "./lib/turnRuntime";
import { unlockNotificationAudio } from "./lib/notificationSound";
import { setVisibleProcess, watchProcesses } from "./lib/processAlerts";
import { WorkspacePanes } from "./surfaces/WorkspacePanes";
import { HomeStart } from "./surfaces/HomeStart";
import { TourFoot } from "./chrome/HomePanel";
import { useTour } from "./hooks/useTour";
import { useUpdateWiring } from "./hooks/useUpdate";
import type { Process } from "./lib/processes";
import { PanePlaceContext } from "./surfaces/chat/panePlace";
import { WorkspaceStart, focusWorkspaceStart } from "./surfaces/WorkspaceStart";
import type { AgentChoice, ProviderId } from "./lib/providers";
import type { NavPlace } from "./chrome/WorkspacePlaces";
import { WorkspaceDialog, type WorkspaceDialogOpen } from "./surfaces/WorkspaceDialog";
import { focus as focusBlock } from "./lib/transcript";
import type { Session, Tab } from "./lib/types";

/** Until the workspace's commands have loaded: one list, so the chats do not redraw. */
const NO_PROCESSES: Process[] = [];

/**
 * Pages take over the main area; only settings swaps the sidebar too. They stack over
 * the tabs, so anything that opens or picks a tab has to leave the page first.
 */
export function App() {
  // The daemon runs turns whether or not anyone asked for one — a routine comes
  // due, a bot writes to another — so the window listens from the moment it
  // opens rather than from the first thing the user sends.
  useEffect(() => void boot(), []);
  useEffect(() => startSettings(GLOBAL_KEYS), []);
  useEffect(() => onSettingSaveFailed((_key, error) => showFailure("Could not save a setting", error)), []);
  useEffect(unlockNotificationAudio, []);
  useSelectAllScope();
  useBrowserBridge();
  useLoadKeybindings();
  // Hints that print a chord read it as they render; a rebind redraws them.
  useKeyOverrides();

  const workspaces = useWorkspaces();
  const sidebar = useSidebarWidth();
  const explorerWidth = useSidebarWidth("explorer:width", 280);
  const active = workspaces.active;
  const workspaceId = active?.id ?? null;
  const explorer = useExplorer(workspaceId);
  // Home is a workspace with no project: one folder, no git, its own panel and start page.
  const isHome = active?.home === true;
  const {
    sessions,
    all,
    create,
    update,
    rename,
    remove,
    forget,
    onGone: onSessionsGone,
    reorder,
    dropWorkspace: forgetSessions,
  } = useSessions(workspaceId);
  const { blank, markBlank, listBlank } = useBlankSessions(all);
  const listed = useMemo(() => sessions.filter((session) => !blank.has(session.id)), [blank, sessions]);
  const work = useWorkContext(active, sessions, { workspaces: workspaces.workspaces, sessions: all });
  const { tabs, worktrees, current } = work;
  // The daemon deletes sessions on its own too (their age, their worktree): their tabs go with their rows.
  const { closeForSession } = tabs;
  useEffect(() => {
    const off = onSessionsGone((ids) => ids.forEach(closeForSession));
    return () => off();
  }, [onSessionsGone, closeForSession]);
  // A turn that ends may have made or removed a worktree: git is read again then, not only when the window comes back.
  const working = sessions.filter((session) => session.status === "working").length;
  const { reread: rereadTrees } = worktrees;
  // The sidebar lists the chosen machine's worktrees, which a session on screen need not be on.
  const side = useChosenTrees(active, tabs.envId, worktrees);
  const sidePathOf = useCallback(
    (session: Session) => {
      if (!side.elsewhere || !side.workspace) return work.pathOf(session);
      if ((machineOfSession(session.id) ?? LOCAL) !== side.env) return null;
      return sessionPath(session, side.workspace, side.trees.known ? side.trees.list : null);
    },
    [side, work],
  );
  const wasWorking = useRef(working);
  useEffect(() => {
    if (working < wasWorking.current) void rereadTrees().catch(() => {});
    wasWorking.current = working;
  }, [working, rereadTrees]);
  const tour = useTour(workspaces.home, workspaces.projects, all);
  // A page opened anywhere ticks the tour's last step.
  const { triedBrowser } = tour;
  const openedPage = tabs.tabs.some((tab) => tab.kind === "browser");
  useEffect(() => {
    if (openedPage) triedBrowser();
  }, [openedPage, triedBrowser]);
  // A workspace this machine has no folder for yet has an empty path: there is nothing to list.
  const treePath = current?.path || active?.path || null;
  // A chat from before its workspace had a folder of its own goes on where it began: its files are there.
  const chatOnScreen = tabs.active?.kind === "session" ? tabs.active.sessionId : null;
  const chatPath = treePath && sessionFolder(sessions.find((session) => session.id === chatOnScreen) ?? null, treePath, active);
  const files = useProjectFiles(chatPath, tabs.envId);
  // The explorer's own pick of worktree: it holds until the tab on screen moves to another.
  const [explorerRoot, setExplorerRoot] = useExplorerRoot(active?.id ?? null, treePath);

  // Nothing in the window goes until the daemon has said yes: a refusal, or a machine
  // that is off, keeps its tabs and what was typed in them. Dropping its panes then ends
  // its shells; its sessions' CLIs, tabs open or closed, crewd ends with the workspace.
  const { dropWorkspace: forgetTabs } = tabs;
  const { remove: deleteWorkspace } = workspaces;
  const { forget: forgetExplorer } = explorer;
  const removeWorkspace = useCallback(
    async (id: string) => {
      const gone = all.filter((session) => session.workspaceId === id);
      await deleteWorkspace(id);
      forgetTabs(id);
      forgetSessions(id);
      forgetExplorer(id);
      // What was being written in it goes too, its sessions' as well: drafts are kept on this Mac, so a
      // workspace on another machine cannot clear them.
      drafts.forget(startDraftKey(id));
      for (const session of gone) drafts.forget(sessionDraftKey(session.id));
    },
    [all, deleteWorkspace, forgetExplorer, forgetSessions, forgetTabs],
  );

  // The daemon deletes its sessions with it; the strip it had goes the way a
  // workspace's does, once the daemon has said yes: a refusal keeps both.
  const removeWorktree = useCallback(
    async (tree: NonNullable<typeof current>, force: boolean) => {
      const gone = sessions.filter((session) => sidePathOf(session) === tree.path).map((session) => session.id);
      await side.trees.remove(tree, force);
      if (active) forgetTabs(`${active.id}@${tree.path}`);
      await forget(gone);
    },
    [active, forget, forgetTabs, sessions, side.trees, sidePathOf],
  );

  const confirms = useConfirmations({
    closeTabsFor: tabs.closeForSession,
    removeSession: remove,
    removeWorkspace,
    removeWorktree,
    rereadWorktrees: side.trees.reread,
  });

  const workspaceIds = useMemo(() => workspaces.workspaces.map((workspace) => workspace.id), [workspaces.workspaces]);
  useEffect(() => watchProcesses(workspaceIds), [workspaceIds]);
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [dialog, setDialog] = useState<"new-worktree" | "shortcuts" | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  // The workspace whose name the rail asked to rename, until the sidebar settles it.
  const [renameWanted, setRenameWanted] = useState<string | null>(null);
  // Destructured: the hook returns a fresh object each render, and these
  // callbacks are dependencies of half the shell.
  const {
    page,
    settings,
    isWorkspace,
    isRoutines,
    close: closePage,
    toggle: togglePage,
    openSettings,
    openServices: showServices,
    openRoutines,
    openRoutine,
  } = usePages();
  useUpdateWiring(openSettings);
  const connectorsAlert = useConnectorsAlert();
  // A session's Connectors chip: the app's Connectors, with what that session's project has on top.
  const openConnectors = useCallback((sessionId: string) => openSettings("connectors", sessionId), [openSettings]);
  const openUsage = useCallback(() => openSettings("usage"), [openSettings]);
  const openProvider = useCallback(
    (provider: string, envId: string) => {
      setProvidersEnv(envId);
      requestJump(`provider-${provider}`);
      openSettings("providers");
    },
    [openSettings],
  );
  // Settings lives in the sidebar, so opening it opens the sidebar; leaving puts back a closed one.
  // Adjusted while rendering, on the page opening or closing, not on a toggle while it is open.
  const settingsOpen = settings !== null;
  const [settingsWas, setSettingsWas] = useState({ open: false, sidebarClosed: false });
  if (settingsOpen !== settingsWas.open) {
    setSettingsWas({ open: settingsOpen, sidebarClosed: settingsOpen && !sidebarOpen });
    if (settingsOpen) setSidebarOpen(true);
    else if (settingsWas.sidebarClosed) setSidebarOpen(false);
  }
  const processes = useProcesses(workspaceId);

  // With only the main checkout there is no other worktree to tell apart.
  const { tabPlaceOf } = work;

  const nav = useNavigation({
    tabs,
    sessions,
    confirms,
    removeSession: remove,
    listSession: listBlank,
    closePage,
  });

  // Where each service can run, the main checkout first, and what runs where: removing a worktree says what it
  // stops, and the sidebar counts the services up.
  const places = useMemo<Place[]>(
    () =>
      worktrees.list.map((tree) => ({
        worktree: tree.main ? null : tree.path,
        label: worktreeLabel(tree),
      })),
    [worktrees.list],
  );
  const commandCounts = useMemo(() => {
    const list = processes.processes ?? [];
    const live = liveRuns(list);
    const running = new Map<string, string[]>();
    for (const { process, run } of live) {
      const path = run.worktree ?? active?.path ?? "";
      running.set(path, [...(running.get(path) ?? []), process.name]);
    }
    return {
      running,
      live: live.length,
      // The services with a run up, as the page's Running tab counts them: one running in two worktrees is one.
      up: new Set(live.map(({ process }) => process.id)).size,
    };
  }, [active?.path, processes.processes]);
  // The worktree on screen: where Start all starts.
  const here = places.find((place) => place.worktree === work.placeIn) ?? places[0] ?? { worktree: null, label: "main" };
  const servicesOpen = page.kind === "services";
  // To the Services list, from the palette or a run's tab; already there, it stays as it is.
  const openServices = useCallback(() => !servicesOpen && showServices(), [servicesOpen, showServices]);
  // The workspace's place the main panel shows, and going to one; a session or a bot picked goes back to the tabs.
  // Its Settings is a dialog over the page, not a page: the sidebar marks it while it is open.
  const [editing, setEditing] = useState<WorkspaceDialogOpen | null>(null);
  const navPlace: NavPlace = editing ? "customize" : servicesOpen ? "services" : isRoutines ? "routines" : "tabs";
  const pickPlace = (place: NavPlace) => {
    if (place === navPlace) return;
    if (place === "customize") return active && setEditing({ mode: "edit", workspace: active });
    if (place === "services") togglePage({ kind: "services" });
    if (place === "routines") togglePage({ kind: "routines", draft: null });
  };
  // A file dropped on the strip opens as ⌘K's Files would open it: one in the worktree
  // keeps its path there, one from elsewhere resolves against its own folder.
  const { openFile } = nav;
  const openDropped = useCallback(
    (paths: string[]) => {
      for (const path of paths) {
        const name = path.split("/").pop() ?? path;
        const relative = chatPath && path.startsWith(`${chatPath}/`) ? path.slice(chatPath.length + 1) : name;
        openFile({ path, relative, name });
      }
    },
    [openFile, chatPath],
  );
  const sheet = useBotSheet({ create, update, openSession: nav.openSession });
  const envs = useEnvironments({ workspaces, active, closePage, openTabIn: nav.openTabIn });
  // One object per machine, so the open dialog keeps what's typed while the window renders.
  const making = useMemo<WorkspaceDialogOpen | null>(() => (envs.making ? { mode: "create", envId: envs.making } : null), [envs.making]);

  const { activate } = workspaces;
  const openNotified = useNotificationTarget({
    sessions: all,
    activeWorkspaceId: workspaceId,
    visibleSessionId: isWorkspace && tabs.active?.kind === "session" ? tabs.active.sessionId : null,
    activate,
    stripReady: tabs.ready,
    openSession: nav.openSession,
    closePage,
  });

  // What the start screen's `@` names: the workspace's bots and sessions, as a session's composer does.
  const startAgents = useMemo(() => all.filter((session) => session.workspaceId === active?.id), [all, active?.id]);

  useDockBadge(all);
  useMarkSeen(all, isWorkspace && tabs.active?.kind === "session" ? tabs.active.sessionId : null);
  // The run on screen, whose crash needs no toast: one's output on the Services page, else a run's own tab. A
  // service's editor shows no run, so it counts as none.
  const servicesView = page.kind === "services" ? page.view : undefined;
  const seen =
    servicesView?.kind === "output" ? { processId: servicesView.id, worktree: servicesView.worktree }
    : isWorkspace && tabs.active?.kind === "process" ? { processId: tabs.active.processId, worktree: tabs.active.worktree }
    : null;
  const seenProcessId = seen?.processId ?? null;
  const seenWorktree = seen?.worktree ?? null;
  useEffect(() => {
    setVisibleProcess(seenProcessId ? { processId: seenProcessId, worktree: seenWorktree } : null);
  }, [seenProcessId, seenWorktree]);

  // The worktree the sidebar's + asked the start screen to start in, until a tab comes up.
  const { setStartIn } = work;
  const { createSession, newSession, startSession } = useLaunch({
    startsOn: work.startsOn,
    create,
    markBlank,
    openSession: nav.openSession,
    showStart: (place) => {
      closePage();
      setStartIn(place ?? null);
      tabs.select(null);
      // Already on screen, it does not mount again to take the focus.
      window.setTimeout(focusWorkspaceStart, 0);
    },
  });

  // A chat that can take nothing new (a retired provider's) offers the start screen, in its own worktree.
  const startSessionIn = useCallback(
    (provider: ProviderId, worktree: string | null) => startSession(provider, worktree ?? undefined),
    [startSession],
  );

  // ⌘T and the plus open a blank tab, which becomes what is picked in it, in its seat. On one already, ⌘T
  // selects what was typed there instead of piling up another.
  const { placeIn, startsOn } = work;
  const { envId: shownOn } = tabs;
  const openNewTab = useCallback(() => {
    closePage();
    const on = tabs.active;
    if (isBlankTab(on) && workspaceId) return focusBlankTab(paneId(workspaceId, on.id));
    // Beside what is on screen, unless its machine is off: nothing could be started from there.
    const at = startsOn();
    tabs.open(at.envId === shownOn ? newBlankTab(placeIn) : onMachine(newBlankTab(at.worktree), at.envId));
  }, [closePage, tabs, placeIn, shownOn, startsOn, workspaceId]);
  // The start screen's message starts where the screen says, in a folder of that machine.
  const askHere = useCallback(
    (text: string, choice: AgentChoice, path: string | null, files: AttachedFile[], envId: string) => {
      const place = envId === shownOn && path && path !== active?.path ? path : null;
      return newSession(choice, place, text, files, envId);
    },
    [active?.path, newSession, shownOn],
  );
  // Where what a machine lacks is put right: a shell there, in this workspace.
  const openTerminalHere = useCallback(
    (envId: string) => {
      if (workspaceId) nav.openTabIn(workspaceId, onMachine(newMachineTab(), envId));
    },
    [nav, workspaceId],
  );
  // What a blank tab finds by name: the workspace's bots and sessions, the never-used ones left out as the sidebar leaves them.
  const blankAgents = useMemo(() => startAgents.filter((session) => !blank.has(session.id)), [startAgents, blank]);
  const pickInBlank = useCallback(
    (pane: { workspaceId: string; tab: Tab }, pick: BlankPick): void | Promise<void> => {
      if (pane.tab.kind !== "blank") return;
      const { worktree } = pane.tab;
      switch (pick.kind) {
        case "session":
          // Made while the field waits; it fills this blank tab wherever the screen has gone since.
          return createSession(pick.choice, worktree, undefined, undefined, envOfTab(pane.tab, pane.workspaceId)).then((session) => {
            if (session) tabs.fill(pane.workspaceId, pane.tab.id, { id: sessionTabId(session.id), kind: "session", sessionId: session.id });
          });
        case "existing":
          return nav.openSession(pick.session);
        case "terminal":
          return nav.openTerminal(worktree);
        case "browser":
          return nav.openBrowser(pick.url, pick.incognito);
        case "bot":
          return sheet.newBot();
        case "setup":
          return openSettings("providers");
      }
    },
    [createSession, tabs, nav, sheet, openSettings],
  );

  // A session the palette found, at the line it found: at once in this workspace, or once its own is on screen.
  const opening = useRef<{ session: Session; pos: number | null } | null>(null);
  const openFound = useCallback(
    (session: Session, pos: number | null) => {
      closePage();
      nav.openSession(session);
      if (pos !== null) void focusBlock(session.id, pos, Number.POSITIVE_INFINITY);
    },
    [closePage, nav],
  );
  useEffect(() => {
    const wanted = opening.current;
    if (!wanted || active?.id !== wanted.session.workspaceId) return;
    opening.current = null;
    openFound(wanted.session, wanted.pos);
  }, [active?.id, openFound]);

  useAppCommands({
    workspaces,
    tabs,
    pages: { isWorkspace, close: closePage, toggle: togglePage, openSettings },
    palette,
    togglePalette: (mode: PaletteMode) => setPalette((open) => (open === mode ? null : mode)),
    closePalette: () => setPalette(null),
    sheetOpen: sheet.sheet !== null,
    closeSheet: sheet.close,
    toggleSidebar: () => setSidebarOpen((open) => !open),
    toggleExplorer: () => {
      closePage();
      explorer.toggle("files");
    },
    searchFiles: () => {
      closePage();
      explorer.toggle("search", selectedLine());
    },
    // The chord that opened a new bot's dialog closes it again.
    newBot: () => (sheet.sheet?.session === null ? sheet.close() : sheet.newBot()),
    newSession: () => void newSession(),
    newBrowser: (incognito) => nav.openBrowser("", incognito),
    closeTab: nav.closeTab,
    inTabs: nav.inTabs,
    newWorktree: () => !isHome && setDialog("new-worktree"),
    toggleShortcuts: () => setDialog((open) => (open === "shortcuts" ? null : "shortcuts")),
    openWorkspace: envs.openWorkspace,
    openHistory: () => nav.openStub("history", "History"),
    openCommands: openServices,
    startAllCommands: startableIn(processes.processes ?? [], here.worktree).length > 0 ? () => void processes.startAll(here.worktree) : null,
    stopAllCommands: commandCounts.live > 0 ? () => void processes.stopAll() : null,
    zoom: tabs.active?.kind === "browser" || isTerminalTab(tabs.active) ? null : (delta) => void zoomApp(delta),
  });

  if (workspaces.loading || sidebar.width === null) return <div className="h-full" />;

  const activeSessionId = tabs.active?.kind === "session" ? tabs.active.sessionId : null;
  const openPalette = (mode: PaletteMode) => setPalette(mode);

  // The content's worktree line, which can still move a session nobody has written to.
  const paneTab = tabs.active;
  const paneSession = paneTab?.kind === "session" ? all.find((s) => s.id === paneTab.sessionId) : undefined;
  const paneFresh = paneSession?.kind === "terminal" && !paneSession.providerSessionId && !paneSession.cursor;
  const panePath = paneTab && tabPlaceOf ? tabPlaceOf(paneTab) : null;
  const panePlaces = worktrees.list.map((tree) => ({ path: tree.path, label: worktreeLabel(tree) }));
  const panePlace = panePlaces.find((p) => p.path === panePath) ?? null;
  const paneMove =
    paneFresh && paneTab && paneSession
      ? (path: string) =>
          void newSession(
            {
              provider: paneSession.provider as AgentChoice["provider"],
              model: paneSession.model,
              effort: paneSession.effort as AgentChoice["effort"],
              access: paneSession.autonomy,
              ...(paneSession.serviceTier ? { serviceTier: paneSession.serviceTier } : {}),
            },
            path === active?.path ? null : path,
          ).then(async (moved) => {
            if (!moved) return;
            // What is being written goes along, as it stands now that the new session is there to take it.
            const written = sessionDraftKey(paneSession.id);
            drafts.write(sessionDraftKey(moved.id), drafts.read(written));
            // The new one takes the old one's place and, once it is gone, its name.
            nav.closeTab(paneTab.id);
            const deleted = await api.deleteSession(paneSession.id).then(
              () => true,
              () => false,
            );
            // One that could not be deleted is still there to write in.
            if (deleted) drafts.forget(written);
            void rename(moved.id, paneSession.name);
          })
      : null;

  // The fresh session on screen can start in another worktree; its first screen says so and offers it.
  const panePick =
    paneMove && panePlace && paneSession
      ? {
          sessionId: paneSession.id,
          place: panePlace,
          places: panePlaces,
          onMove: paneMove,
          onCreate: worktrees.branching ? undefined : async (branch: string) => paneMove((await worktrees.create(branch)).path),
          blocked: worktrees.branching,
        }
      : null;

  return (
    <>
    <LinkRouter open={nav.openLink} />
    <Toaster onOpen={openNotified} sessions={all} />
    {/* Inert while a settings dialog is open; the dialog is portaled out of it. */}
    <div data-app className="flex h-full">
      <SlideShell
        open={sidebarOpen}
        width={sidebar.width}
        sidebar={active && (
        <AppSidebar
          open
          shown={sidebarOpen}
          width={sidebar.width}
          onResize={sidebar.resize}
          settings={settings}
          onSelectSettings={openSettings}
          rail={{
            workspaces: workspaces.projects,
            home: workspaces.home,
            activeId: active.id,
            sessions: all,
            settingsOpen: settings !== null,
            settingsAlert: connectorsAlert,
            // Picking a workspace is going back to it, out from under any page.
            onSelect: (id) => {
              closePage();
              setRenameWanted(null);
              workspaces.activate(id);
            },
            onCreate: envs.openWorkspace,
            onRequestRename: setRenameWanted,
            onRemove: (workspace) => confirms.askWorkspace(workspace, tabs.unsavedIn(workspace.id)),
            onReorder: workspaces.reorder,
            onOpenSettings: () => (settings ? closePage() : openSettings()),
            onOpenUsage: () => openSettings("usage"),
          }}
          sessions={{
            workspace: side.workspace ?? active,
            worktrees: side.trees.list,
            treesEnv: side.env,
            sessions: listed,
            // Under a page no session is on screen, so none is marked.
            activeSessionId: isWorkspace ? activeSessionId : null,
            nav: { current: navPlace, running: commandCounts.up, onPick: pickPlace },
            onSelect: nav.openSession,
            // The main checkout is stored as null, so it asks for no worktree.
            onNewBot: (path) => {
              // It is made where the sections are: the start screen of that machine goes up under the dialog.
              if (side.elsewhere) {
                tabs.select(null);
                work.setStartIn(path ?? null, side.env);
              }
              sheet.newBot(path === undefined || path === (side.workspace ?? active).path ? undefined : path);
            },
            // A worktree's own menu passes its path; the main checkout is stored as null.
            onNewSession: (path) => {
              startSession(undefined, path);
              if (path && side.elsewhere) work.setStartIn(path, side.env);
            },
            onRemoveWorktree: (tree) =>
              confirms.askWorktree(
                tree,
                sessions.filter((session) => sidePathOf(session) === tree.path),
                tabs.unsavedIn(`${active.id}@${tree.path}`),
                commandCounts.running.get(tree.path) ?? [],
              ),
            onEdit: sheet.editBot,
            onRename: (session, name) => void rename(session.id, name),
            onRemove: confirms.askSession,
            onRemoveMany: confirms.askSessions,
            onReorder: reorder,
            home: isHome ? { foot: tour.shown ? <TourFoot steps={tour.steps} onDismiss={tour.dismiss} /> : null } : undefined,
            onRenameWorkspace: (name) => void workspaces.rename(active.id, name),
            renameWanted,
            onRenameSettled: () => setRenameWanted(null),
          }}
        />
      )}
      >
      <main className="flex min-w-0 flex-1 flex-col bg-chrome">
        <Pages
          page={page}
          workspaces={workspaces.workspaces}
          activeWorkspace={active}
          sessions={sessions}
          onConfirm={confirms.ask}
          onOpenTerminal={envs.openTerminalOn}
          onOpenSignIn={nav.openSignIn}
          inset={!sidebarOpen}
          onClose={closePage}
          renderServices={() =>
            active && (
              <ServicesView
                key={active.id}
                workspaceId={active.id}
                processes={processes}
                places={places}
                sessions={all}
                onOpenBrowser={(url) => nav.openBrowser(url)}
                onConfirm={confirms.ask}
                open={servicesView ?? null}
                onOpen={showServices}
              />
            )
          }
        />
        {/* Hidden, not unmounted: bot and terminal processes stay alive. */}
        <div hidden={!isWorkspace} className="flex min-h-0 flex-1 flex-col">
          <TabBar
            inset
            tabs={tabs.tabs}
            activeId={tabs.active?.id ?? null}
            sessions={sessions}
            onSelect={tabs.select}
            onClose={nav.closeTab}
            onCloseMany={nav.closeTabs}
            onReopen={tabs.reopen}
            onEditSession={sheet.editBot}
            onReorder={tabs.reorder}
            onPin={tabs.pin}
            onUnpin={tabs.unpin}
            onNewTab={openNewTab}
            context={{
              workspace: isHome ? "Home" : (active?.name ?? ""),
              // The worktree on screen, by its real branch; a checkout with no branch names none.
              branch: isHome || !work.current || (work.current.main && !work.current.branch) ? "" : worktreeLabel(work.current),
              onSwitch: () => openPalette("context"),
            }}
            groups={null}
            onDropFiles={openDropped}
          />

          {workspaces.error && (
            <div className="border-b border-border px-3 py-2 text-danger">{workspaces.error}</div>
          )}

          <div data-sheet="workspace" className="flex min-h-0 flex-1">
            {/* The content, not the tab, says its worktree. */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <PanePlaceContext value={panePick}>
            <WorkspacePanes
              tab={tabs.active}
              strip={tabs.tabs}
              closedStrip={tabs.closed}
              onOpenPage={tabs.openPage}
              empty={
                isHome ? (
                  <HomeStart
                    key={active.id}
                    workspaceId={active.id}
                    firstRun={workspaces.projects.length === 0}
                    cwd={active.path || null}
                    onAsk={(text, choice, files, envId) => askHere(text, choice, null, files, envId)}
                    onPickMachine={work.startOn}
                    onOpenTerminal={openTerminalHere}
                    onOpenFolder={envs.openWorkspace}
                    onNewBot={() => sheet.newBot()}
                    onOpenBrowser={() => nav.openBrowser("")}
                  />
                ) : active ? (
                  <WorkspaceStart
                    key={active.id}
                    workspaceId={active.id}
                    places={panePlaces}
                    agents={startAgents}
                    defaultPath={work.placeIn ?? (active.path || null)}
                    onPlace={work.pickPlace}
                    onPickMachine={work.startOn}
                    onOpenTerminal={openTerminalHere}
                    onCreateWorktree={worktrees.branching ? undefined : async (branch) => work.pickPlace((await worktrees.create(branch)).path)}
                    branching={worktrees.branching}
                    onAsk={askHere}
                  />
                ) : undefined
              }
              panes={tabs.panes}
              workspaces={workspaces.workspaces}
              sessions={all}
              placeOf={work.placeOf}
              cwd={chatPath}
              hasWorkspace={active !== null}
              onCreateWorkspace={envs.openWorkspace}
              onOpenFile={nav.openFile}
              onOpenFolder={(chosen) => {
                const path = active ? throughLink(chosen, active) : chosen;
                if (!treePath || !path.startsWith(`${treePath}/`)) return;
                closePage();
                explorer.setMode("files");
                void showFolder(treePath, tabs.envId, path);
              }}
              onOpenFileInBrowser={nav.openFileInBrowser}
              onOpenSession={nav.openSessionById}
              onPatchBrowser={tabs.patchBrowser}
              onClearTerminalInput={tabs.clearInput}
              onOpenBrowserTab={tabs.openIn}
              onAdoptBrowserTab={tabs.adopt}
              onCloseBrowserTab={tabs.closeIn}
              files={files}
              onConfirm={confirms.ask}
              renderBlank={(pane) => (
                <BlankTab paneId={pane.id} visible={pane.visible} agents={blankAgents} onPick={(pick) => pickInBlank(pane, pick)} />
              )}
              renderProcess={(tab) => (
                <ProcessTab
                  key={tab.id}
                  processId={tab.processId}
                  worktree={tab.worktree}
                  place={places.find((place) => place.worktree === tab.worktree)?.label ?? tab.worktree ?? "main"}
                  processes={processes}
                  onBack={openServices}
                  backLabel="All services"
                />
              )}
              // Chrome's way: the entry loads where History was, so the tab turns into the page.
              onOpenHistory={(url) => {
                const history = tabs.active;
                nav.openBrowser(url);
                if (history?.kind === "stub" && history.stub === "history") tabs.close(history.id);
              }}
              processes={processes.processes ?? NO_PROCESSES}
              onOpenProcessRun={nav.openProcessRun}
              onOpenConnectors={openConnectors}
              onOpenUsage={openUsage}
              onOpenLogin={nav.openLogin}
              onStartSession={startSessionIn}
              onOpenProvider={openProvider}
            />
            </PanePlaceContext>
            </div>
            {explorer.open && explorerRoot && explorerWidth.width !== null && (
              <Explorer
                root={explorerRoot}
                envId={tabs.envId}
                width={explorerWidth.width}
                onResize={explorerWidth.resize}
                focus={explorer.focus}
                active={tabFile(tabs.active)?.path ?? null}
                onOpenFile={nav.openFile}
                places={worktrees.list.map((tree) => ({ path: tree.path, label: worktreeLabel(tree) }))}
                onRoot={setExplorerRoot}
              />
            )}
          </div>
        </div>
      </main>
      {/* The right panel hangs here, from the main sheet's edge; each chat brings its own (SidePanel). */}
      <div data-side-slot hidden={!isWorkspace} className="ds-side-col" style={{ width: 0 }} />
      </SlideShell>


      <WorkspaceDialog
        open={editing ?? making}
        workspaces={workspaces.workspaces}
        onCreated={(workspace, leftovers) => {
          envs.made(workspace);
          // Made, but something written after it was refused: the same dialog, now on the workspace, says what.
          if (leftovers.length) setEditing({ mode: "edit", workspace, section: leftovers[0]!.section, leftovers });
        }}
        onClose={() => {
          setEditing(null);
          envs.closeMaking();
        }}
        onRename={(workspace, name) => void workspaces.rename(workspace.id, name)}
        onOpenTerminal={(workspace, envId) => {
          setEditing(null);
          nav.openTabIn(workspace.id, onMachine(newMachineTab(), envId));
        }}
        onRemove={(workspace) => confirms.askWorkspace(workspace, tabs.unsavedIn(workspace.id))}
        onManageConnectors={() => {
          setEditing(null);
          envs.closeMaking();
          openSettings("connectors");
        }}
      />

      {palette && active && (
        <CommandPalette
          key={palette}
          mode={palette}
          files={files}
          recentFiles={tabs.recentFiles}
          sessions={sessions}
          allSessions={all}
          activeSessionId={activeSessionId}
          workspaces={workspaces.workspaces}
          activeWorkspaceId={active.id}
          worktrees={worktrees.list}
          onOpenFile={nav.openFile}
          onOpenSession={(session, pos) => {
            if (session.workspaceId === active.id) return openFound(session, pos);
            opening.current = { session, pos };
            workspaces.activate(session.workspaceId);
          }}
          onSelectWorkspace={(id) => {
            closePage();
            workspaces.activate(id);
          }}
          onClose={() => setPalette(null)}
        />
      )}

      {dialog === "new-worktree" && active && (
        <NewWorktreeDialog
          key={active.id}
          workspace={active}
          base={worktrees.base}
          blocked={worktrees.branching}
          onClose={() => setDialog(null)}
          onCreate={worktrees.create}
          onCreated={(tree) => {
            setDialog(null);
            closePage();
            // The new worktree's start screen: no worktree is switched to apart from what is on screen.
            startSession(undefined, tree.path);
          }}
        />
      )}
      {dialog === "shortcuts" && <ShortcutsDialog onClose={() => setDialog(null)} />}

      <SidebarToggle onClick={() => setSidebarOpen((open) => !open)} />

      <ConfirmDialog confirm={confirms.confirm} onAsk={confirms.ask} onClose={confirms.close} />

      {/* Over the window, not beside the tabs: a bot's settings are no tab. */}
      <BotDialog
        sheet={sheet}
        sessions={sessions}
        // Going to another page leaves the dialog: it is about the window it sank over.
        onNewRoutine={(id) => {
          sheet.close();
          openRoutines(id);
        }}
        onOpenRoutine={(id) => {
          sheet.close();
          openRoutine(id);
        }}
      />

    </div>
    </>
  );
}

/** What ⌘⇧F starts from: the text selected on one line, as VS Code does. */
function selectedLine(): string | undefined {
  const text = window.getSelection()?.toString() ?? "";
  return text.trim() !== "" && !text.includes("\n") && text.length <= 200 ? text : undefined;
}
