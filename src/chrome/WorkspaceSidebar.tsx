// The workspace's sidebar, worktrees and sessions in one scroll. It has the
// search, view menu, selection, drag, keys and menus:
//
//   header    the workspace's name, renamed in place (F2 on its rail mark)
//   places    its Services, Routines and Settings, each filling the main panel
//   bots      faces in a grid, status on the corner; the sessions' view menu
//             never touches them
//   sessions  grouped as the view menu says, and each line says only what its
//             group does not: no grouping or by status, two lines with the
//             worktree under the name; by worktree, or with the worktree
//             hidden, one line. A second line also names the machine, once the
//             workspace has sessions on another one
//
// No worktree is "current": a session belongs to one and says so.
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  EllipsisIcon,
  FolderIcon,
  GitBranchIcon,
  PlusIcon,
  SearchIcon,
  type LucideIcon as Icon,
} from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ActionMenu } from "./ActionMenu";
import { applyHeld, holdOrder, type HeldOrder } from "../lib/heldOrder";
import { WorkspaceTile } from "./WorkspaceTile";
import { WorkspacePlaces, type WorkspacePlacesProps } from "./WorkspacePlaces";
import { BotAvatar } from "./BotAvatar";
import { ProviderIcon } from "./ProviderIcon";
import { RenameRow } from "./RenameRow";
import { SortableItem, SortableList } from "./SortableList";
import { StatusDot } from "./StatusDot";
import { EnvGlyph } from "./EnvBits";
import { useEnvOf } from "../hooks/useEnvLinks";
import { useSessionMachines, type SessionMachine } from "../hooks/useOff";
import { LOCAL, machineOfSession } from "../lib/client/registry";
import { useNow } from "../hooks/useNow";
import { useSidebarPrefs } from "../hooks/useSidebarPrefs";
import { withKeys } from "../lib/commands";
import { IS_MAC, isDeleteChord } from "../lib/hotkey";
import { childrenOf, failedUnseen, unseen } from "../lib/letters";
import {
  DELETE,
  EDIT,
  RENAME,
  SEPARATOR,
  menuFromEvent,
  tidy,
  type MenuAction,
  type MenuEntry,
  type MenuPoint,
} from "../lib/menu";
import { providerLine } from "../lib/providers";
import { NO_SELECTION, pruneSelection, selectClick, type ClickModifiers, type Selection } from "../lib/selection";
import { arrangeSessions, DEFAULT_PREFS, shows, trimSection, type Grouping, type SidebarPrefs, type Trimmed } from "../lib/sidebarPrefs";
import { statusLabel } from "../lib/status";
import { elapsed } from "../lib/time";
import type { Session, SessionStatus, Workspace, Worktree } from "../lib/types";
import { sessionPath, worktreeLabel } from "../lib/worktrees";
import { SidebarViewMenu } from "./SidebarViewMenu";
import { FindField } from "./kit";

export type WorkspaceSidebarProps = {
  workspace: Workspace;
  worktrees: Worktree[];
  sessions: Session[];
  activeSessionId: string | null;
  onSelect: (session: Session) => void;
  onNewBot: (worktree?: string) => void;
  onNewSession: (worktree?: string) => void;
  onRemoveWorktree: (tree: Worktree) => void;
  onEdit: (session: Session) => void;
  onRename: (session: Session, name: string) => void;
  onRemove: (session: Session) => void;
  onRemoveMany: (sessions: Session[]) => void;
  onReorder: (ids: string[]) => void;
  onRenameWorkspace: (name: string) => void;
  /** The workspace whose name the rail asked to rename; it opens the field, then `onRenameSettled`. */
  renameWanted: string | null;
  onRenameSettled: () => void;
  /** The workspace's places under its name: Services, Routines, Settings. */
  nav: WorkspacePlacesProps;
  /** Home's panel: no path, no worktrees and no places, its sessions in one list, and `foot` under them. */
  home?: { foot: ReactNode } | undefined;
};

const NO_TREES: string[] = [];

// ── Reading a session's state ───────────────────────────────────────────────

const running = (s: Session) => s.status === "working" || s.status === "starting";
/** What waits on you: a question, a failure, a pause. */
const urgent = (s: Session) => Boolean(s.paused) || s.status === "needs-input" || s.status === "error" || failedUnseen(s);
/** Finished, and you have not looked: crewd's done (until Mark as Read or opening it), or an idle row with news past what you read. */
const unread = (s: Session, activeId: string | null) => s.id !== activeId && (s.status === "done" || (s.status === "idle" && unseen(s)));

/**
 * The one dot a line shows: its status, with pauses, failures and unread news
 * folded in. A machine that is off left its sessions with the status they had.
 */
function dotOf(s: Session, activeId: string | null, off: boolean): SessionStatus {
  if (off) return "idle";
  if (s.paused) return "needs-input";
  if (failedUnseen(s)) return "error";
  if (unread(s, activeId)) return "done";
  return s.status;
}

const STATUS_GROUPS = [
  { id: "needs", label: "Needs you" },
  { id: "running", label: "Running" },
  { id: "unread", label: "Unread" },
  { id: "idle", label: "Idle" },
] as const;

const IDLE_KEY = "status:idle";

function bucketOf(s: Session, activeId: string | null, off: boolean): (typeof STATUS_GROUPS)[number]["id"] {
  if (off) return "idle";
  if (urgent(s)) return "needs";
  if (running(s)) return "running";
  if (unread(s, activeId)) return "unread";
  return "idle";
}

/** A worktree's mark, as the shipped sidebar draws it: a branch, or a folder for a main checkout with none. */
function TreeGlyph({ tree, className }: { tree: Worktree | undefined; className: string }) {
  return !tree || tree.branch || !tree.main ? <GitBranchIcon aria-hidden className={className} /> : <FolderIcon aria-hidden className={className} />;
}

// ── Menus ───────────────────────────────────────────────────────────────────

const NEW_SESSION_HERE: MenuAction = { id: "new-session", label: "New session here", icon: "terminal" };
const NEW_BOT_HERE: MenuAction = { id: "new-bot", label: "New bot here", icon: "bot" };
const COPY_BRANCH: MenuAction = { id: "copy-branch", label: "Copy branch", icon: "branch" };
const REMOVE_WORKTREE: MenuAction = { ...DELETE, id: "remove-worktree", label: "Remove worktree" };

function sessionActions(session: Session): MenuEntry[] {
  if (session.kind === "bot") return [EDIT, DELETE];
  return [RENAME, DELETE];
}

/** Copy Path joins them in the menu itself. */
function worktreeActions(tree: Worktree): MenuEntry[] {
  return tidy([
    NEW_SESSION_HERE,
    NEW_BOT_HERE,
    SEPARATOR,
    ...(tree.branch ? [COPY_BRANCH] : []),
    SEPARATOR,
    ...(tree.main ? [] : [REMOVE_WORKTREE]),
  ]);
}

type Menu =
  | { kind: "session"; point: MenuPoint; session: Session }
  | { kind: "worktree"; point: MenuPoint; tree: Worktree };

function pointOf(element: HTMLElement): MenuPoint {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + 8, y: rect.bottom };
}

function modifiersOf(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): ClickModifiers {
  return { toggle: IS_MAC ? event.metaKey : event.ctrlKey, range: event.shiftKey };
}

// ── The panel ───────────────────────────────────────────────────────────────

type Section = { key: string; label?: string; tree?: Worktree; sessions: Session[] };

export function WorkspaceSidebar(props: WorkspaceSidebarProps) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [prefs, setPrefs] = useSidebarPrefs();
  const grouping = prefs?.groupBy ?? DEFAULT_PREFS.groupBy;
  const hiddenTrees = prefs?.hiddenTrees ?? NO_TREES;
  const showTree = prefs?.showWorktree ?? DEFAULT_PREFS.showWorktree;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);

  const [folds, setFolds] = useState<Map<string, boolean>>(() => new Map());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const panel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // One panel serves every workspace: another workspace's list starts at its top, not at the offset the last one was left at.
  const place = props.home ? "home" : props.workspace.id;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [place]);
  // Nor does a rename stay open there: its row kept what was typed as it went (RenameRow).
  const [shownPlace, setShownPlace] = useState(place);
  if (shownPlace !== place) {
    setShownPlace(place);
    setRenaming(null);
  }
  const filtering = query.trim().length > 0;
  const activeId = props.activeSessionId;
  const main = props.worktrees.find((tree) => tree.main)?.path ?? props.workspace.path;
  const pathOf = useCallback((s: Session) => sessionPath(s, props.workspace, props.worktrees), [props.workspace, props.worktrees]);
  const machineOf = useSessionMachines(props.sessions);
  // The worktrees listed are the active machine's: the same path on another one is another folder.
  const activeEnv = useEnvOf(props.workspace.id);
  const here = useCallback((s: Session) => (machineOfSession(s.id) ?? LOCAL) === activeEnv, [activeEnv]);
  const treeOf = useCallback(
    (s: Session) => (here(s) ? props.worktrees.find((t) => t.path === pathOf(s)) : undefined),
    [here, pathOf, props.worktrees],
  );
  // A search finds a session by the worktree and the machine its second line names; a bot's tile names none.
  const placeOf = useCallback(
    (s: Session) => {
      const tree = props.home ? undefined : treeOf(s);
      return [tree && worktreeLabel(tree), machineOf(s).name].filter(Boolean).join(" ") || undefined;
    },
    [machineOf, props.home, treeOf],
  );

  // "Rename" on the rail's mark lands here, on the name it renames.
  const wanted = props.renameWanted === props.workspace.id;
  const { onRenameSettled } = props;
  const setNamingOrSettle = useCallback(
    (next: boolean) => {
      setNaming(next);
      if (!next) onRenameSettled();
    },
    [onRenameSettled],
  );

  // The view menu and the find are the sessions': bots keep their own order and every filter passes them by.
  const arranged = useMemo(
    () => (prefs ? arrangeSessions(props.sessions, { ...prefs, hiddenKinds: [] }, query, prefs.ordering, placeOf) : null),
    [placeOf, prefs, props.sessions, query],
  );
  const bots = useMemo(
    () => (prefs ? arrangeSessions(props.sessions, { ...prefs, hiddenKinds: [], hiddenProviders: [] }, "", null).bots : []),
    [prefs, props.sessions],
  );
  const terminals = useMemo(
    () => (arranged?.terminals ?? []).filter((s) => props.home || !here(s) || !hiddenTrees.includes(pathOf(s))),
    [arranged, here, hiddenTrees, pathOf, props.home],
  );

  const failing = useMemo(() => {
    const out = new Set<string>();
    for (const [parent, children] of childrenOf(props.sessions)) if (children.some(failedUnseen)) out.add(parent);
    return out;
  }, [props.sessions]);

  const now = useNow(60_000, prefs !== null && prefs.recency !== "any");
  // The rows say how long ago they moved: "3m" is redrawn when the minute turns, not by every render of the panel.
  const minute = Math.floor(useNow(60_000, prefs !== null && shows(prefs, "updated")) / 60_000);
  const mode: Grouping = props.home ? "none" : grouping;
  // By status, only Idle grows without end: what needs you, runs or waits unread is never folded.
  const trim = useCallback(
    (sessions: Session[], key: string): Trimmed =>
      !prefs || filtering || expanded.has(key) || (mode === "status" && key !== IDLE_KEY)
        ? { shown: sessions, hidden: 0 }
        : trimSection(sessions, prefs, activeId, now),
    [activeId, expanded, filtering, mode, now, prefs],
  );
  const live = useMemo<Section[]>(() => {
    if (mode === "worktree") {
      const trees: Section[] = props.worktrees
        .filter((tree) => !hiddenTrees.includes(tree.path))
        .map((tree) => ({ key: `tree:${tree.path}`, tree, sessions: terminals.filter((s) => here(s) && pathOf(s) === tree.path) }));
      // Another machine's worktrees are not listed, nor are the active one's while it is off: each is one group.
      const machines = new Map<string, Section>();
      for (const s of terminals) {
        const { name, off } = machineOf(s);
        if (here(s) && !(off && props.worktrees.length === 0)) continue;
        const key = `machine:${machineOfSession(s.id) ?? LOCAL}`;
        const section = machines.get(key);
        if (section) section.sessions.push(s);
        else machines.set(key, { key, label: name ?? "This Mac", sessions: [s] });
      }
      return [...trees, ...machines.values()].filter((section) => !filtering || section.sessions.length > 0);
    }
    if (mode === "status")
      return STATUS_GROUPS.map((group) => ({
        key: `status:${group.id}`,
        label: group.label,
        sessions: terminals.filter((s) => bucketOf(s, activeId, machineOf(s).off !== null) === group.id),
      })).filter((section) => section.sessions.length > 0);
    return [{ key: "sessions", sessions: terminals }];
  }, [activeId, filtering, here, hiddenTrees, machineOf, mode, pathOf, props.worktrees, terminals]);

  // Rows stay put while the pointer is over the list, or a row's menu or rename is open: what moved
  // goes to its place once the pointer leaves. A find lists its matches as they are.
  const [frozen, setFrozen] = useState<HeldOrder<Section> | null>(null);
  const [pointing, setPointing] = useState(false);
  const holding = frozen !== null && !filtering && (pointing || menu !== null || renaming !== null);
  const sections = useMemo(() => (holding ? applyHeld(live, frozen, mode === "status") : live), [frozen, holding, live]);
  const onPointerEnter = () => {
    setPointing(true);
    setFrozen(holdOrder(sections));
  };

  const open = (section: Section) => filtering || (folds.get(section.key) ?? true);
  const listed = useMemo(() => new Map(sections.map((section) => [section.key, trim(section.sessions, section.key)])), [sections, trim]);
  const visible = (section: Section) => (open(section) ? (listed.get(section.key)?.shown ?? []) : []);

  const order = [...bots, ...sections.flatMap(visible)].map((s) => s.id);

  // The open session is the one-item selection; a multi-selection is held against the tab it was built on.
  const key = `${props.workspace.id}:${activeId ?? ""}`;
  const base = useMemo<Selection>(() => (activeId ? { ids: [activeId], anchor: activeId } : NO_SELECTION), [activeId]);
  const [held, setHeld] = useState<{ key: string; selection: Selection } | null>(null);
  const selection = held?.key === key ? held.selection : base;
  const setSelection = (next: Selection | ((current: Selection) => Selection)) =>
    setHeld((prev) => {
      const current = prev?.key === key ? prev.selection : base;
      return { key, selection: typeof next === "function" ? next(current) : next };
    });
  const selected = new Set(pruneSelection(selection, order).ids);

  const pick = (session: Session, modifiers: ClickModifiers) => {
    if (!modifiers.toggle && !modifiers.range) {
      setHeld(null);
      props.onSelect(session);
      return;
    }
    setSelection((current) => selectClick(pruneSelection(current, order), order, session.id, modifiers));
  };

  const removeFrom = (session: Session) => {
    if (selected.size > 1 && selected.has(session.id)) props.onRemoveMany(props.sessions.filter((s) => selected.has(s.id)));
    else props.onRemove(session);
  };

  const openMenu = (point: MenuPoint, session: Session) => {
    if (!selected.has(session.id)) setSelection({ ids: [session.id], anchor: session.id });
    setMenu({ kind: "session", point, session });
  };

  const closeSearch = () => {
    setQuery("");
    setSearching(false);
  };

  useEffect(() => {
    if (!searching) return;
    const onPointerDown = (event: PointerEvent) => {
      if (panel.current?.contains(event.target as Node)) return;
      setQuery("");
      setSearching(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [searching]);

  function onPanelKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "/" || event.metaKey || event.ctrlKey) return;
    if ((event.target as HTMLElement).closest("input, textarea")) return;
    event.preventDefault();
    setSearching(true);
  }

  // The rows read what the panel holds now through this, so one that did not change is not drawn again.
  const doing = useRef<RowActions | null>(null);
  useLayoutEffect(() => {
    doing.current = {
      select: (session, event) => pick(session, modifiersOf(event)),
      menu: openMenu,
      clear: () => setHeld(null),
      remove: removeFrom,
      rename: (id) => setRenaming(id),
      edit: props.onEdit,
    };
  });
  const actions = useMemo<RowActions>(
    () => ({
      select: (session, event) => doing.current?.select(session, event),
      menu: (point, session) => doing.current?.menu(point, session),
      clear: () => doing.current?.clear(),
      remove: (session) => doing.current?.remove(session),
      rename: (id) => doing.current?.rename(id),
      edit: (session) => doing.current?.edit(session),
    }),
    [],
  );

  const dot = (session: Session) => dotOf(session, activeId, machineOf(session).off !== null);
  const card = (session: Session): CardProps => ({
    session,
    prefs: prefs!,
    active: session.id === activeId,
    selected: selected.has(session.id),
    dot: dot(session),
    machine: machineOf(session),
    menuOpen: menu?.kind === "session" && menu.session.id === session.id,
    minute,
    actions,
  });

  const rename = (session: Session) => ({
    initial: session.name,
    onCommit: (name: string) => {
      props.onRename(session, name);
      setRenaming(null);
    },
    onCancel: () => setRenaming(null),
  });

  const sessionRow = (session: Session) => {
    const editing = session.id === renaming ? rename(session) : null;
    const tree = treeOf(session);
    // No worktree to name (Home, or a main checkout with no branch) and no machine: no second line to say so.
    const named = !props.home && showTree && tree && !(tree.main && !tree.branch) ? tree : undefined;
    if (mode === "worktree" || (!named && !machineOf(session).name))
      return editing ? (
        <RenameRow key={session.id} className="h-8 px-1" {...editing} />
      ) : (
        <Line key={session.id} {...card(session)} />
      );
    return (
      <TwoLines key={session.id} {...card(session)} tree={named} editing={editing} />
    );
  };

  const botsDraggable = renaming === null;
  const unfold = (key: string, next: boolean) =>
    setExpanded((prev) => {
      const out = new Set(prev);
      if (next) out.add(key);
      else out.delete(key);
      return out;
    });
  const fold = (key: string, next: boolean) => setFolds((prev) => new Map(prev).set(key, next));
  const empty = terminals.length === 0;

  return (
    <div ref={panel} data-sidebar-panel onKeyDown={onPanelKey} className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-3" onPointerEnter={onPointerEnter} onPointerLeave={() => setPointing(false)}>
        {props.home ? (
          <div className="flex h-12 items-center pr-2 pl-3">
            <span className={`${NAME_TYPE} min-w-0 truncate`}>Home</span>
          </div>
        ) : (
          <WorkspaceBanner workspace={props.workspace} naming={naming || wanted} onNaming={setNamingOrSettle} onRename={props.onRenameWorkspace} />
        )}

        <WorkspacePlaces {...props.nav} />

        {/* Bots, as they are today. */}
        {prefs && (
          <div className="px-2 pb-1">
            <div className="flex h-8 items-center gap-0.5 pl-2">
              <span className="min-w-0 flex-1 truncate text-text-muted">Bots</span>
              <HeaderButton icon={PlusIcon} label={withKeys("New bot", "new-bot")} onClick={() => props.onNewBot(main)} />
            </div>
            {bots.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-0.5">
                <SortableList ids={bots.map((s) => s.id)} disabled={!botsDraggable} onReorder={props.onReorder}>
                  {bots.map((session, at) => (
                    <SortableItem key={session.id} id={session.id} index={at} group="bots" disabled={!botsDraggable}>
                      <Tile {...card(session)} failed={failing.has(session.id)} />
                    </SortableItem>
                  ))}
                </SortableList>
              </div>
            ) : (
              <button
                type="button"
                data-nav
                onClick={() => props.onNewBot(main)}
                className="flex w-full items-center gap-2.5 rounded-chrome px-2 py-2 text-left outline-none hover:bg-hover focus-visible:bg-hover"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-border-strong text-icon">
                  <PlusIcon aria-hidden className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px]">New bot</span>
              </button>
            )}
          </div>
        )}

        {/* Sessions: search, the view menu and a new one, then the groups. */}
        <div className="px-2">
          {/* Its own row of space under it: ungrouped, the first session would sit flush against the find's fill. */}
          <div className="-mx-2 px-2 pb-1">
            {searching ? (
              <SidebarFind
                query={query}
                onChange={setQuery}
                onClose={() => {
                  closeSearch();
                  panel.current?.querySelector<HTMLElement>("[data-nav][aria-current]")?.focus();
                }}
                onEnter={() => {
                  const first = sections.flatMap(visible)[0];
                  if (first) props.onSelect(first);
                }}
                onDown={() => panel.current?.querySelector<HTMLElement>("[data-nav][data-session]")?.focus()}
              />
            ) : (
              <div className="flex h-8 items-center gap-0.5 pl-2">
                <span className="min-w-0 flex-1 truncate text-text-muted">Sessions</span>
                <HeaderButton icon={SearchIcon} label="Find  /" onClick={() => setSearching(true)} />
                {prefs && (
                  <SidebarViewMenu
                    prefs={prefs}
                    onChange={setPrefs}
                    grouping={mode}
                    worktrees={props.home ? [] : props.worktrees}
                  />
                )}
                <HeaderButton icon={PlusIcon} label={withKeys("New session", "new-session")} onClick={() => props.onNewSession()} />
              </div>
            )}
          </div>

          {prefs &&
            sections.map((section) => {
              const mine = listed.get(section.key) ?? { shown: [], hidden: 0 };
              const isOpen = open(section);
              return (
                <div key={section.key} className="pb-1">
                  {section.tree ? (
                    <WorktreeHeading
                      tree={section.tree}
                      open={isOpen}
                      count={section.sessions.length}
                      loudest={loudest(section.sessions.map(dot))}
                      showDiff={shows(prefs, "diff")}
                      onRemove={() => !section.tree!.main && props.onRemoveWorktree(section.tree!)}
                      onFold={(next) => fold(section.key, next)}
                      onAdd={() => props.onNewSession(section.tree!.path)}
                      onMenu={(point) => setMenu({ kind: "worktree", point, tree: section.tree! })}
                    />
                  ) : (
                    section.label && (
                      <button
                        type="button"
                        onClick={() => fold(section.key, !isOpen)}
                        className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] text-text-muted hover:text-text"
                      >
                        <ChevronRightIcon className={`size-3 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                        <span className="min-w-0 flex-1 truncate">{section.label}</span>
                        <span className="tabular-nums">{section.sessions.length}</span>
                      </button>
                    )
                  )}
                  {isOpen && (
                    // Under a worktree, its sessions start where its name does (8px pad + 16px icon + 8px
                    // gap = 32px: pl-6 plus a line's own px-2). No line hangs from the icon: the indent says it.
                    <div className={section.tree ? "pl-6" : ""}>
                      {mine.shown.length > 0 && (
                        <div className="flex flex-col gap-0.5">
                          {mine.shown.map(sessionRow)}
                        </div>
                      )}
                      <MoreRow hidden={mine.hidden} open={expanded.has(section.key)} onToggle={(next) => unfold(section.key, next)} />
                      {section.tree && mine.shown.length + mine.hidden === 0 && (
                        <NewSessionRow onClick={() => props.onNewSession(section.tree!.path)} />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          {/* By worktree, each heading starts its own; a workspace with no folder here yet has no headings. */}
          {prefs && empty && (mode !== "worktree" || !props.workspace.path) &&
            (filtering ? (
              <p className="px-2 py-1.5 text-[12px] text-placeholder">No matches</p>
            ) : (
              <NewSessionRow onClick={() => props.onNewSession()} />
            ))}
        </div>
      </div>

      {props.home?.foot}

      {menu?.kind === "session" && (
        <ActionMenu
          key={menu.session.id}
          point={menu.point}
          compact
          actions={
            selected.size > 1 && selected.has(menu.session.id)
              ? [{ ...DELETE, label: `Delete ${selected.size} Items` }]
              : sessionActions(menu.session)
          }
          onPick={(id) => {
            const session = menu.session;
            setMenu(null);
            if (id === "rename") {
              queueMicrotask(() => setRenaming(session.id));
              return;
            }
            if (id === "edit") props.onEdit(session);
            if (id === "delete") removeFrom(session);
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {menu?.kind === "worktree" && (
        <ActionMenu
          key={menu.tree.path}
          point={menu.point}
          title={worktreeLabel(menu.tree)}
          path={menu.tree.path}
          actions={worktreeActions(menu.tree)}
          onPick={(id) => {
            const tree = menu.tree;
            setMenu(null);
            if (id === "new-session") props.onNewSession(tree.path);
            if (id === "new-bot") props.onNewBot(tree.path);
            if (id === "copy-branch" && tree.branch) void navigator.clipboard.writeText(tree.branch);
            if (id === "remove-worktree") props.onRemoveWorktree(tree);
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

// ── The header ──────────────────────────────────────────────────────────────

/**
 * The workspace at the top of the panel: its tile, small (the rail shows it large), and its name, centred on the
 * places' icons under it, the name starting where their labels do. F2 on its rail mark turns the name into the field.
 */
function WorkspaceBanner({
  workspace,
  naming,
  onNaming,
  onRename,
}: {
  workspace: Workspace;
  naming: boolean;
  onNaming: (naming: boolean) => void;
  onRename: (name: string) => void;
}) {
  return (
    <div data-banner title={naming ? undefined : workspace.path || undefined} className="flex h-12 items-center gap-2 px-3.5">
      <WorkspaceTile workspace={workspace} size="sm" />
      {naming ? (
        <NameField
          initial={workspace.name}
          onDone={(next) => {
            onNaming(false);
            if (next && next !== workspace.name) onRename(next);
          }}
        />
      ) : (
        <span className={`${NAME_TYPE} min-w-0 flex-1 truncate`}>{workspace.name}</span>
      )}
    </div>
  );
}

/** The name's type, shared by the title and its field so renaming changes nothing but the caret. */
const NAME_TYPE = "text-[15px] leading-6 font-semibold tracking-[-0.01em] text-text";

function NameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(commit ? value.trim() : null);
  };
  return (
    <input
      ref={(node) => {
        if (node && !done.current && document.activeElement !== node) {
          node.focus({ preventScroll: true });
          node.select();
        }
      }}
      value={value}
      aria-label="Workspace name"
      spellCheck={false}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") {
          event.stopPropagation();
          finish(false);
        }
      }}
      // The title itself, editable: the same type in the same place, nothing behind it but the caret.
      className={`${NAME_TYPE} h-6 min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 outline-none`}
    />
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function HeaderButton({
  icon: Glyph,
  label,
  onClick,
  className = "",
}: {
  icon: Icon;
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-tauri-drag-region="false"
      onClick={onClick}
      className={`grid size-6 shrink-0 place-items-center rounded-md text-icon outline-none transition-[color,background-color,opacity] hover:bg-hover hover:text-text focus-visible:bg-hover ${className}`}
    >
      <Glyph className="size-4" />
    </button>
  );
}

function NewSessionRow({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-nav
      onClick={onClick}
      className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] text-text-muted outline-none hover:bg-hover hover:text-text focus-visible:bg-hover"
    >
      <PlusIcon aria-hidden className="size-3.5 shrink-0" />
      New session
    </button>
  );
}

function loudest(dots: SessionStatus[]): SessionStatus {
  for (const status of ["needs-input", "error", "working", "starting", "done"] as const) if (dots.includes(status)) return status;
  return "idle";
}

/**
 * A worktree's heading when sessions are grouped by it: a place, not a
 * selection. Its colour, its branch, its changes; the caret folds it, its plus
 * starts a session there, its menu holds the rest. Folded, its loudest dot.
 */
function WorktreeHeading({
  tree,
  open,
  count,
  loudest: status,
  showDiff,
  onRemove,
  onFold,
  onAdd,
  onMenu,
}: {
  tree: Worktree;
  open: boolean;
  count: number;
  loudest: SessionStatus;
  showDiff: boolean;
  onRemove: () => void;
  onFold: (open: boolean) => void;
  onAdd: () => void;
  onMenu: (point: MenuPoint) => void;
}) {
  return (
    <div className="group/tree relative">
      <button
        type="button"
        data-nav
        aria-expanded={open}
        title={tree.path}
        onClick={() => onFold(!open)}
        onContextMenu={(event) => onMenu(menuFromEvent(event))}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            if ((event.key === "ArrowRight") === open) return;
            event.preventDefault();
            onFold(event.key === "ArrowRight");
          } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
            event.preventDefault();
            onMenu(pointOf(event.currentTarget));
          } else if (isDeleteChord(event)) {
            event.preventDefault();
            onRemove();
          }
        }}
        className="flex h-8 w-full items-center gap-2 rounded-chrome pr-2 pl-2 text-left outline-none transition-colors hover:bg-hover focus-visible:bg-hover"
      >
        <span className="grid size-4 shrink-0 place-items-center">
          <TreeGlyph tree={tree} className="size-3.5 text-icon group-hover/tree:hidden" />
          <ChevronRightIcon className={`hidden size-3.5 text-icon transition-transform group-hover/tree:block ${open ? "rotate-90" : ""}`} />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-text/85">{worktreeLabel(tree)}</span>
        <span className="flex shrink-0 items-center gap-2 transition-opacity group-hover/tree:opacity-0">
          {open && showDiff && (tree.add > 0 || tree.del > 0) && (
            <span className="text-[11px] tabular-nums">
              <span className="text-success">+{tree.add}</span> <span className="text-danger">−{tree.del}</span>
            </span>
          )}
          {!open && count > 0 && <span className="text-[11px] text-text-muted tabular-nums">{count}</span>}
          {!open && <StatusDot status={status} />}
        </span>
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`New session in ${worktreeLabel(tree)}`}
        title={`New session in ${worktreeLabel(tree)}`}
        onClick={onAdd}
        className="absolute top-1 right-1 grid size-6 place-items-center rounded-md text-icon opacity-0 transition-opacity group-hover/tree:opacity-100 hover:bg-hover hover:text-text"
      >
        <PlusIcon className="size-3.5" />
      </button>
    </div>
  );
}

function MoreRow({ hidden, open, onToggle }: { hidden: number; open: boolean; onToggle: (open: boolean) => void }) {
  if (!open && hidden === 0) return null;
  return (
    <button
      type="button"
      data-nav
      aria-expanded={open}
      onClick={() => onToggle(!open)}
      className="mt-0.5 flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] text-text-muted outline-none hover:bg-hover hover:text-text focus-visible:bg-hover"
    >
      {open ? <ChevronUpIcon aria-hidden className="size-3.5 shrink-0" /> : <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />}
      {open ? "Show less" : `${hidden} more`}
    </button>
  );
}

function SidebarFind({
  query,
  onChange,
  onClose,
  onEnter,
  onDown,
}: {
  query: string;
  onChange: (query: string) => void;
  onClose: () => void;
  onEnter: () => void;
  onDown: () => void;
}) {
  return (
    <FindField
      value={query}
      label="Find sessions"
      onChange={onChange}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onEnter();
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          onDown();
        }
      }}
    />
  );
}

// ── Bots and sessions ───────────────────────────────────────────────────────

/** What a row does, for every row alike: one stable object, so a row that did not change is not drawn again. */
type RowActions = {
  select: (session: Session, event: MouseEvent<HTMLButtonElement>) => void;
  menu: (point: MenuPoint, session: Session) => void;
  clear: () => void;
  remove: (session: Session) => void;
  rename: (id: string) => void;
  edit: (session: Session) => void;
};

type CardProps = {
  session: Session;
  prefs: SidebarPrefs;
  active: boolean;
  selected: boolean;
  /** Its status with pauses, failures and unread news folded in. */
  dot: SessionStatus;
  /** One object per machine, kept while nothing about it changes. */
  machine: SessionMachine;
  /** Its menu is up: the ellipsis that opens it stays shown. */
  menuOpen: boolean;
  /** The minute it is drawn in: "3m" under its name moves on without the row changing. */
  minute: number;
  actions: RowActions;
};

/**
 * The ellipsis over a session's right end, shown on hover (or while its menu is
 * up): the same menu a right-click opens, under the button. A press while the
 * menu is up only closes it, as the menu closes itself on any press outside.
 */
function RowMenuButton({ label, open, onMenu }: { label: string; open: boolean; onMenu: (point: MenuPoint) => void }) {
  const wasOpen = useRef(false);
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`More actions for ${label}`}
      title="More actions"
      aria-haspopup="menu"
      aria-expanded={open}
      onPointerDown={() => {
        wasOpen.current = open;
      }}
      onClick={(event) => {
        if (wasOpen.current) {
          wasOpen.current = false;
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        onMenu({ x: rect.left, y: rect.bottom + 4 });
      }}
      className={`absolute top-1 right-1 grid size-6 place-items-center rounded-md text-icon transition-opacity hover:bg-hover hover:text-text group-hover/row:opacity-100 aria-expanded:bg-hover aria-expanded:text-text ${open ? "opacity-100" : "opacity-0"}`}
    >
      <EllipsisIcon className="size-3.5" />
    </button>
  );
}

/** What sits under the ellipsis falls away while it shows. */
const UNDER_MENU = (open: boolean) => `transition-opacity group-hover/row:opacity-0 ${open ? "opacity-0" : ""}`;

const SURFACE = (active: boolean, selected: boolean) =>
  active ? "bg-selected" : selected ? "bg-selected/60" : "hover:bg-hover focus-visible:bg-hover";

const FOCUS = "outline-none focus-visible:ring-1 focus-visible:ring-border-strong";

function cardKeys(on: { rename?: (() => void) | undefined; menu: (point: MenuPoint) => void; clear: () => void; remove: () => void }) {
  return (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "F2" && on.rename) {
      event.preventDefault();
      on.rename();
    } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      on.menu(pointOf(event.currentTarget));
    } else if (event.key === "Escape") {
      on.clear();
    } else if (isDeleteChord(event)) {
      event.preventDefault();
      on.remove();
    }
  };
}

/** A bot, as today: its face and its name, its status on the face's corner. */
const Tile = memo(function Tile({ session, active, selected, failed, machine, actions }: CardProps & { failed: boolean }) {
  return (
    <button
      type="button"
      data-nav
      data-session={session.id}
      data-selected={selected || undefined}
      onClick={(event) => actions.select(session, event)}
      onContextMenu={(event) => actions.menu(menuFromEvent(event), session)}
      onKeyDown={cardKeys({ rename: () => actions.edit(session), menu: (point) => actions.menu(point, session), clear: actions.clear, remove: () => actions.remove(session) })}
      title={[session.description || session.name, whereLine(machine)].filter(Boolean).join("\n")}
      aria-current={active ? "page" : undefined}
      aria-label={session.name}
      className={`flex w-full min-w-0 flex-col items-center gap-1 rounded-xl px-1 pt-2 pb-1.5 transition-colors duration-150 ease-out ${SURFACE(active, selected)} ${FOCUS}`}
    >
      <span className="relative">
        <BotAvatar seed={session.id} bare animated={session.status === "working" && !machine.off} className="size-10" />
        {!machine.off && <Badge status={session.status} />}
        {failed && !machine.off && (
          <span role="img" aria-label="A session it started failed" title="A session it started failed" className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-danger ring-2 ring-sidebar" />
        )}
      </span>
      <span className={`w-full truncate text-center text-[12px] ${active ? "font-medium" : ""}`}>{session.name}</span>
      {machine.off && <span className="-mt-1 w-full truncate text-center text-[11px] text-text-muted tabular-nums">{machine.off}</span>}
    </button>
  );
});

const BADGE: Partial<Record<SessionStatus, string>> = {
  "needs-input": "bg-warning",
  done: "bg-info",
  error: "bg-danger",
};

function Badge({ status }: { status: SessionStatus }) {
  if (status === "idle" || status === "exited") return null;
  return (
    <span
      role="img"
      aria-label={statusLabel(status)}
      className={`absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-sidebar ${status === "working" ? "opacity-0 motion-reduce:opacity-100" : ""}`}
    >
      {status === "working" || status === "starting" ? (
        <StatusDot status={status} className="size-3" />
      ) : (
        <span className={`size-2.5 rounded-full ${BADGE[status]}`} />
      )}
    </span>
  );
}

/** "On studio", and that it is off when it is. */
const whereLine = ({ name, off }: SessionMachine) => (name ? `On ${name}${off ? ` (${off.toLowerCase()})` : ""}` : null);

const titleOf = (session: Session, machine: SessionMachine) =>
  [
    session.name,
    providerLine(session.provider, session.model),
    session.launchedBy ? `Started by ${session.launchedByName ?? "a session"}` : null,
    whereLine(machine),
  ]
    .filter(Boolean)
    .join("\n");

/** When the session last moved or, while its machine is off, since when it is. */
function When({ session, prefs, machine, className }: { session: Session; prefs: SidebarPrefs; machine: SessionMachine; className: string }) {
  if (machine.off)
    return (
      <span data-off className="shrink-0 text-text-muted tabular-nums">
        {machine.off}
      </span>
    );
  if (!shows(prefs, "updated")) return null;
  return <span className={`shrink-0 tabular-nums ${className}`}>{elapsed(session.updatedAt)}</span>;
}

/** A session on one line, under its worktree's heading: what runs it, its name, when, its dot. */
const Line = memo(function Line({ session, prefs, active, selected, dot, machine, menuOpen, actions }: CardProps) {
  const onMenu = (point: MenuPoint) => actions.menu(point, session);
  return (
    <div className="group/row relative">
      <button
        type="button"
        data-nav
        data-session={session.id}
        data-selected={selected || undefined}
        onClick={(event) => actions.select(session, event)}
        onContextMenu={(event) => onMenu(menuFromEvent(event))}
        onKeyDown={cardKeys({ rename: () => actions.rename(session.id), menu: onMenu, clear: actions.clear, remove: () => actions.remove(session) })}
        title={titleOf(session, machine)}
        aria-current={active ? "page" : undefined}
        className={`flex h-8 w-full items-center gap-2.5 rounded-chrome px-2 text-left transition-colors duration-150 ease-out ${SURFACE(active, selected)} ${FOCUS}`}
      >
        <ProviderIcon provider={session.provider} className="size-4" />
        <span className={`min-w-0 flex-1 truncate ${active || dot === "done" ? "font-medium" : ""}`}>{session.name}</span>
        <span className={`flex shrink-0 items-center gap-2.5 text-[12px] ${UNDER_MENU(menuOpen)}`}>
          <When session={session} prefs={prefs} machine={machine} className="text-text-muted" />
          {shows(prefs, "status") && <StatusDot status={dot} />}
        </span>
      </button>
      <RowMenuButton label={session.name} open={menuOpen} onMenu={onMenu} />
    </div>
  );
});

/**
 * A session on two lines: what runs it, its name and its dot; under the name,
 * the worktree it belongs to, its machine when it is not a given, and when it
 * last moved. Renaming swaps the name for the field and keeps the second line
 * where it was.
 */
const TwoLines = memo(function TwoLines({
  session,
  prefs,
  active,
  selected,
  dot,
  tree,
  machine,
  editing,
  menuOpen,
  actions,
}: CardProps & {
  tree: Worktree | undefined;
  editing: { initial: string; onCommit: (name: string) => void; onCancel: () => void } | null;
}) {
  const onMenu = (point: MenuPoint) => actions.menu(point, session);
  // The second line keeps the first's columns: the worktree's glyph sits under the provider's mark.
  const second = (
    <span className="flex h-4 min-w-0 items-center gap-2.5 text-[11.5px] text-text-muted">
      <span className="grid w-4 shrink-0 place-items-center">
        {tree ? <TreeGlyph tree={tree} className="size-3 shrink-0" /> : <EnvGlyph remote={machine.remote} className="size-3" />}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {tree && <span className="min-w-0 truncate">{worktreeLabel(tree)}</span>}
        {machine.name && (
          <span data-row-machine className={`flex min-w-0 items-center gap-1 ${tree ? "max-w-[55%] shrink-0" : ""}`}>
            {tree && <EnvGlyph remote={machine.remote} className="size-3" />}
            <span className="min-w-0 truncate">{machine.name}</span>
          </span>
        )}
      </span>
      <When session={session} prefs={prefs} machine={machine} className="text-placeholder" />
    </span>
  );
  const icon = (
    <span className="grid w-4 shrink-0 place-items-center">
      <ProviderIcon provider={session.provider} className="size-4" />
    </span>
  );
  if (editing)
    return (
      // Only the field has a ground while renaming: the row's own falls away.
      <div className="flex w-full flex-col gap-0.5 rounded-chrome px-2 py-1">
        <span className="flex h-6 items-center gap-2.5">
          {icon}
          <RenameRow className="-ml-2 h-6" {...editing} />
        </span>
        {second}
      </div>
    );
  return (
    <div className="group/row relative">
      <button
        type="button"
        data-nav
        data-session={session.id}
        data-selected={selected || undefined}
        onClick={(event) => actions.select(session, event)}
        onContextMenu={(event) => onMenu(menuFromEvent(event))}
        onKeyDown={cardKeys({ rename: () => actions.rename(session.id), menu: onMenu, clear: actions.clear, remove: () => actions.remove(session) })}
        title={titleOf(session, machine)}
        aria-current={active ? "page" : undefined}
        className={`flex w-full flex-col gap-0.5 rounded-chrome px-2 py-1 text-left transition-colors duration-150 ease-out ${SURFACE(active, selected)} ${FOCUS}`}
      >
        <span className="flex h-6 items-center gap-2.5">
          {icon}
          <span className={`min-w-0 flex-1 truncate ${active || dot === "done" ? "font-medium" : ""}`}>{session.name}</span>
          {shows(prefs, "status") && (
            <span className={`flex ${UNDER_MENU(menuOpen)}`}>
              <StatusDot status={dot} />
            </span>
          )}
        </span>
        {second}
      </button>
      <RowMenuButton label={session.name} open={menuOpen} onMenu={onMenu} />
    </div>
  );
});

