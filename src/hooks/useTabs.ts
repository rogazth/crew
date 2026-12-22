import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../lib/api';
import { safeStart } from '../lib/browser/safeStart';
import {
  activateTab,
  bringPage,
  closeSessionTab,
  closeTab,
  NO_TABS,
  offPages,
  fillBlankTab,
  isBlankTab,
  openTab,
  panesOf,
  patchBrowserTab,
  clearTerminalInput,
  parseTabs,
  persistedTabs,
  pinTab,
  childTabToParent,
  reopenTab,
  reorderTabs,
  selectTab,
  stepTab,
  type TabRegistry,
  type TabState,
  unpinTab,
  withRecent,
} from '../lib/tabs';
import { collapseGroup, collapseOthers, expandGroup, revealActive, visibleIn, type PlaceOf } from '../lib/tabGroups';
import type { BrowserTabPatch } from '../lib/tabs';
import type { ProjectFile, Tab } from '../lib/types';
import { migrateLegacyTabs } from '../lib/tabsMigration';
import { tabEvents } from '../lib/tabsTrace';
import { trace } from '../lib/trace';
import { discardEdits, fileName, unsavedTabs } from '../lib/unsavedEdits';
import { fileKey } from '../lib/fileKey';
import { envOf, LOCAL } from '../lib/client/registry';
import { envOfTab, placed, workspaceOfStrip } from '../lib/tabMachine';

const NO_COLLAPSED: string[] = [];

/** The strips dropping `id` takes: its own, and a workspace's worktrees' too. */
const within = (id: string, key: string) => key === id || (!id.includes('@') && key.startsWith(`${id}@`));

/** A strip's files with unsaved edits, each with the machine it is on. */
const unsavedOf = (strip: string, tabs: Tab[]) =>
  tabs.flatMap((tab) => {
    const envId = envOfTab(tab, strip);
    return unsavedTabs([tab], envId).map((file) => ({ file, envId }));
  });

/**
 * Tabs belong to a context — a workspace — and survive a restart. A context this window has shown
 * keeps its entry for the rest of the run: its panes stay mounted behind the one
 * on screen, which is what keeps their processes alive across a switch.
 * `placeOf` names each tab's worktree while tabs are kept together and a
 * worktree's can fold into a chip; null otherwise.
 */
export function useTabs(workspaceId: string | null, placeOf: PlaceOf | null = null) {
  const [registry, setRegistry] = useState<TabRegistry>({});
  // A workspace is read once. Re-reading on every switch would hand back the
  // saved tabs while the live ones are still on screen.
  const asked = useRef(new Set<string>());
  // Only a context whose saved tabs have been read may be written back: one
  // seeded early would otherwise overwrite them before they are read.
  const restoredIds = useRef(new Set<string>());
  /** Contexts whose saved tabs could not be read, to ask for again. */
  const unread = useRef(new Set<string>());
  const [failedReads, setFailedReads] = useState(0);

  /** Reads a context's saved strip, once, and merges in whatever was opened there before it arrived. */
  const restore = useCallback((id: string) => {
    if (asked.current.has(id)) return;
    asked.current.add(id);
    void migrateLegacyTabs()
      .then(() => api.stateGet(`tabs:${id}`))
      .then(parseTabs)
      .then(async (saved) => ((await safeStart()) ? offPages(saved) : saved))
      // A tab opened into this context before its saved ones arrived joins them.
      .then((restored) => {
        restoredIds.current.add(id);
        setRegistry((prev) => {
          const early = prev[id];
          if (!early) return { ...prev, [id]: restored };
          const known = new Set(restored.tabs.map((tab) => tab.id));
          const tabs = [...restored.tabs, ...early.tabs.filter((tab) => !known.has(tab.id))];
          return { ...prev, [id]: withRecent({ ...restored, tabs, activeId: early.activeId ?? restored.activeId }) };
        });
      })
      // Taken as empty, the next change would be written over the saved tabs.
      .catch(() => {
        asked.current.delete(id);
        unread.current.add(id);
        setFailedReads((count) => count + 1);
      });
  }, []);

  useEffect(() => {
    if (!failedReads) return;
    const timer = setTimeout(() => {
      const ids = [...unread.current];
      unread.current.clear();
      ids.forEach(restore);
    }, Math.min(500 * 2 ** (failedReads - 1), 10_000));
    return () => clearTimeout(timer);
  }, [failedReads, restore]);

  useEffect(() => {
    if (workspaceId) restore(workspaceId);
  }, [workspaceId, restore]);

  const state = workspaceId ? registry[workspaceId] : undefined;

  // Any workspace can change, not just the one on screen: a page behind a
  // workspace switch still finishes loading and retitles its tab.
  const saved = useRef<TabRegistry>({});
  useEffect(() => {
    for (const [id, next] of Object.entries(registry)) {
      if (saved.current[id] === next || !restoredIds.current.has(id)) continue;
      saved.current[id] = next;
      void api.stateSet(`tabs:${id}`, JSON.stringify(persistedTabs(next))).catch(() => {});
    }
  }, [registry]);

  // Tabs opened, closed and switched to, by kind and id, in every workspace that was already restored.
  const traced = useRef<TabRegistry>({});
  useEffect(() => {
    for (const event of tabEvents(traced.current, registry)) trace.info(event.message, event.fields);
    traced.current = registry;
  }, [registry]);

  // Every change keeps the strip's recent order, so the tab brought on screen
  // is the newest, and a closed one leaves it.
  const mutateIn = useCallback((id: string, step: (state: TabState) => TabState) => {
    setRegistry((prev) => {
      const current = prev[id];
      if (!current) return prev;
      const next = withRecent(step(current));
      return next === current ? prev : { ...prev, [id]: next };
    });
  }, []);

  /** Like mutateIn, for a context that may not be restored yet: it starts empty and merges later. */
  const seedIn = useCallback((id: string, step: (state: TabState) => TabState) => {
    setRegistry((prev) => {
      const current = prev[id] ?? NO_TABS;
      const next = withRecent(step(current));
      return next === prev[id] ? prev : { ...prev, [id]: next };
    });
  }, []);

  /**
   * Tab actions from the keyboard and the strip aim at the workspace on screen.
   * Whatever brings a folded tab on screen — the sidebar, a reopen — unfolds its worktree.
   */
  const mutate = useCallback(
    (step: (state: TabState) => TabState) => {
      if (!workspaceId) return;
      const reveal = (s: TabState) => (placeOf ? revealActive(s, placeOf) : s);
      mutateIn(workspaceId, (s) => reveal(step(reveal(s))));
    },
    [workspaceId, mutateIn, placeOf],
  );

  /**
   * A tab opened from the strip, the sidebar or ⌘K: closed right away, it hands back the tab it came from.
   * Opened while a blank tab is on screen, it takes that tab's seat, as a page typed into Chromium's new tab does.
   */
  const open = useCallback(
    (tab: Tab) =>
      mutate((s) => {
        const on = s.tabs.find((t) => t.id === s.activeId);
        return openTab(s, placed(tab, on, s.tabs, workspaceId ?? ''), { lookup: true, ...(isBlankTab(on) && { into: on.id }) });
      }),
    [mutate, workspaceId],
  );
  /** A pick that took a while (a session being made) fills the blank tab it was made in, wherever the screen is now. */
  const fill = useCallback(
    (workspaceId: string, blankId: string, tab: Tab) =>
      mutateIn(workspaceId, (s) => fillBlankTab(s, blankId, placed(tab, s.tabs.find((t) => t.id === blankId), s.tabs, workspaceId))),
    [mutateIn],
  );
  /** A link followed from the tab on screen: its child, beside it; `background` keeps the screen where it is. */
  const openLink = useCallback(
    (tab: Tab, background = false) =>
      mutate((s) => {
        const from = s.tabs.find((t) => t.id === s.activeId);
        return openTab(s, placed(tab, from, s.tabs, workspaceId ?? ''), s.activeId === null ? {} : { opener: s.activeId, background });
      }),
    [mutate, workspaceId],
  );
  const close = useCallback(
    (id: string) => mutate((s) => closeTab(s, id, visibleIn(s, placeOf))),
    [mutate, placeOf],
  );
  /** A session's tab can live in any context, so every one of them lets it go. */
  const closeForSession = useCallback(
    (sessionId: string) =>
      setRegistry((prev) => {
        let changed = false;
        const next: TabRegistry = {};
        for (const [id, state] of Object.entries(prev)) {
          next[id] = withRecent(closeSessionTab(state, sessionId));
          if (next[id] !== state) changed = true;
        }
        return changed ? next : prev;
      }),
    [],
  );
  /** A subagent's tab in the strip (restored from an older layout) becomes its parent's. */
  const childToParent = useCallback(
    (childTabId: string, parentTab: Tab) => mutate((s) => childTabToParent(s, childTabId, parentTab)),
    [mutate],
  );
  const reopen = useCallback(() => mutate(reopenTab), [mutate]);
  /** A page a chat names, by its id: selected, reopened, or opened again from its saved stack. */
  const openPage = useCallback(
    (id: string, saved?: { url: string; title: string }) => mutate((s) => bringPage(s, id, saved)),
    [mutate],
  );
  const step = useCallback(
    (delta: number) => mutate((s) => stepTab(s, delta, visibleIn(s, placeOf))),
    [mutate, placeOf],
  );
  const activate = useCallback((index: number) => mutate((s) => activateTab(s, index)), [mutate]);
  const select = useCallback((id: string | null) => mutate((s) => selectTab(s, id)), [mutate]);
  const reorder = useCallback((ids: string[]) => mutate((s) => reorderTabs(s, ids)), [mutate]);
  const pin = useCallback((id: string) => mutate((s) => pinTab(s, id)), [mutate]);
  const unpin = useCallback((id: string) => mutate((s) => unpinTab(s, id)), [mutate]);
  /** Folds `place`'s tabs into a chip where `at` stands. */
  const collapse = useCallback(
    (place: string, at: string) => placeOf && mutate((s) => collapseGroup(s, place, at, placeOf)),
    [mutate, placeOf],
  );
  const collapseOther = useCallback(
    (place: string) => placeOf && mutate((s) => collapseOthers(s, place, placeOf)),
    [mutate, placeOf],
  );
  const expand = useCallback(
    (place: string) => placeOf && mutate((s) => expandGroup(s, place, placeOf)),
    [mutate, placeOf],
  );

  /**
   * Brings `tabId` on screen in a context that may not be read yet: the tab
   * waits as its active one and takes over once the saved tabs arrive.
   */
  const selectIn = useCallback((id: string, tabId: string) => seedIn(id, (s) => selectTab(s, tabId)), [seedIn]);
  /** A tab for a context other than the one on screen: a page's own, or the worktree about to show. */
  const openIn = useCallback(
    (id: string, tab: Tab, opts?: { after?: string; opener?: string; background?: boolean }) =>
      seedIn(id, (s) => openTab(s, placed(tab, s.tabs.find((t) => t.id === (opts?.opener ?? opts?.after)), s.tabs, id), opts)),
    [seedIn],
  );
  /**
   * A tab an agent needs in a context: it joins the strip behind whatever is
   * on screen, and the context's saved strip is read, so the tab is saved
   * with the rest instead of living only in this window.
   */
  const adopt = useCallback(
    (id: string, tab: Tab) => {
      seedIn(id, (s) => (s.tabs.some((t) => t.id === tab.id) ? s : openTab(s, tab, { background: true })));
      restore(id);
    },
    [seedIn, restore],
  );
  const patchBrowser = useCallback(
    (id: string, tabId: string, patch: BrowserTabPatch) =>
      mutateIn(id, (s) => patchBrowserTab(s, tabId, patch)),
    [mutateIn],
  );

  const clearInput = useCallback(
    (id: string, tabId: string) => mutateIn(id, (s) => clearTerminalInput(s, tabId)),
    [mutateIn],
  );

  /** The strips as of the last render, for reads outside one. */
  const live = useRef(registry);
  useEffect(() => {
    live.current = registry;
  }, [registry]);

  /** A tab an agent is done with, closed in its own strip. False when it is not there. */
  const closeIn = useCallback(
    (id: string, tabId: string) => {
      if (!live.current[id]?.tabs.some((t) => t.id === tabId)) return false;
      mutateIn(id, (s) => closeTab(s, tabId, id === workspaceId ? visibleIn(s, placeOf) : undefined));
      return true;
    },
    [mutateIn, workspaceId, placeOf],
  );

  /** The files whose unsaved edits dropping `id` would lose, for the prompt that asks. */
  const unsavedIn = useCallback(
    (id: string) =>
      Object.entries(live.current).flatMap(([key, strip]) =>
        within(id, key) ? unsavedOf(key, strip.tabs).map(({ file }) => fileName(file)) : [],
      ),
    [],
  );

  /**
   * The workspace, or one worktree of it, is gone: its panes unmount, which ends
   * what they were running. A workspace takes its worktrees' strips with it.
   * Its saved strip goes too, since nothing writes it again and the same
   * worktree made anew would restore it. crewd drops a removed workspace's
   * worktree strips itself, the ones this window never read included. The
   * removal was confirmed, so its files' unsaved edits go as well.
   */
  const dropWorkspace = useCallback((id: string) => {
    const gone = (key: string) => within(id, key);
    for (const [key, strip] of Object.entries(live.current)) {
      if (!gone(key)) continue;
      for (const { file, envId } of unsavedOf(key, strip.tabs)) discardEdits(fileKey(envId, file.path));
    }
    for (const key of asked.current) if (gone(key)) asked.current.delete(key);
    for (const key of restoredIds.current) if (gone(key)) restoredIds.current.delete(key);
    for (const key of unread.current) if (gone(key)) unread.current.delete(key);
    for (const key of Object.keys(saved.current)) if (gone(key)) delete saved.current[key];
    void api.stateDelete(`tabs:${id}`).catch(() => {});
    setRegistry((prev) => {
      const keys = Object.keys(prev).filter(gone);
      if (keys.length === 0) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });
  }, []);

  /** Strips as they stand: live when this window holds them, else as crewd saved them. */
  const strips = useCallback(async (ids: string[]) => {
    await migrateLegacyTabs();
    const stored = await Promise.all(
      ids.map((id) => api.stateGet(`tabs:${id}`).then(parseTabs)),
    );
    return Object.fromEntries(ids.map((id, at) => [id, live.current[id] ?? stored[at]!]));
  }, []);

  /**
   * Strips traded for others at once, the way switching between tabs per
   * worktree and all together does: `next` takes over, and the `gone` strips
   * go, here and in crewd. A gone strip stays read, so the switch never brings
   * back the copy crewd is still deleting.
   */
  const replace = useCallback((next: TabRegistry, gone: string[]) => {
    for (const id of Object.keys(next)) {
      asked.current.add(id);
      restoredIds.current.add(id);
    }
    for (const id of gone) {
      restoredIds.current.delete(id);
      delete saved.current[id];
      void api.stateDelete(`tabs:${id}`).catch(() => {});
    }
    setRegistry((prev) => {
      const out = { ...prev, ...next };
      for (const id of gone) delete out[id];
      return out;
    });
  }, []);

  const panes = useMemo(() => panesOf(registry, workspaceId), [registry, workspaceId]);
  // A tab brought on screen from another workspace, before this one showed, unfolds too.
  const shown = useMemo(() => (state && placeOf ? revealActive(state, placeOf) : state), [state, placeOf]);
  const tabs = shown?.tabs ?? NO_TABS.tabs;
  const active = tabs.find((t) => t.id === shown?.activeId) ?? null;
  /** The machine of what is on screen; with nothing on screen, the workspace's. */
  const envId = !workspaceId ? LOCAL : active ? envOfTab(active, workspaceId) : envOf(workspaceOfStrip(workspaceId));
  // One on another machine isn't at its path on this one.
  const recentFiles = useMemo(
    () => filesOf(shown, (tab) => !workspaceId || envOfTab(tab, workspaceId) === envId),
    [shown, workspaceId, envId],
  );
  return {
    tabs,
    active,
    recentFiles,
    collapsed: shown?.collapsed ?? NO_COLLAPSED,
    closed: shown?.closed ?? NO_TABS.closed,
    panes,
    open,
    openLink,
    close,
    closeForSession,
    childToParent,
    reopen,
    openPage,
    step,
    activate,
    select,
    reorder,
    pin,
    unpin,
    collapse,
    collapseOther,
    expand,
    selectIn,
    openIn,
    adopt,
    closeIn,
    patchBrowser,
    fill,
    clearInput,
    dropWorkspace,
    /** The strip on screen takes tabs: before its saved ones are read, opening one does nothing. */
    ready: state !== undefined,
    workspaceId,
    envId,
    unsavedIn,
    strips,
    replace,
  };
}

/** How many files the palette offers before anything is typed. */
const RECENT_FILES = 6;

/** The files last on screen, newest first: the open ones in the strip's recent order, then the ones closed. */
function filesOf(state: TabState | undefined, here: (tab: Tab) => boolean): ProjectFile[] {
  if (!state) return [];
  const byId = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const ordered = [...(state.recent ?? []).flatMap((id) => byId.get(id) ?? []), ...state.tabs, ...state.closed];
  const seen = new Set<string>();
  const out: ProjectFile[] = [];
  for (const tab of ordered) {
    if (tab.kind !== "file" || seen.has(tab.path) || !here(tab)) continue;
    seen.add(tab.path);
    out.push({ name: tab.relative.split("/").at(-1) ?? tab.relative, path: tab.path, relative: tab.relative });
    if (out.length === RECENT_FILES) break;
  }
  return out;
}
