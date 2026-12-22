import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useHeldTabs } from "../hooks/useBrowserLeases";
import { useBrowserPrefs } from "../hooks/useBrowserPrefs";
import { useDownloads } from "../hooks/useBrowserSignals";
import { useCommands } from "../hooks/useCommand";
import * as api from "../lib/api";
import { loadSitePermissions } from "../hooks/useSitePermissions";
import { downloads as downloadStore, isRunning } from "../lib/browser/downloads";
import { paneHandle } from "../lib/browser/handles";
import { shieldFocus } from "../lib/browser/agentFocus";
import { handoffs } from "../lib/browser/agentPages";
import { leases, whenSourced } from "../lib/browser/leases";
import { pages } from "../lib/browser/pageStore";
import { prompts } from "../lib/browser/prompts";
import { safeStart } from "../lib/browser/safeStart";
import { liveGuests, sweep, SWEEP_MS, touch, type MemoryPressure, type Warm } from "../lib/browser/retention";
import type { CloseTabAnswer, CloseTabRequest } from "../lib/browser/bridge";
import { browserHost } from "../lib/host";
import { placed } from "../lib/tabMachine";
import { newBrowserTab, paneId, type BrowserTabPatch } from "../lib/tabs";
import type { Session, SessionStatus, Tab } from "../lib/types";
import type { MountedPane } from "./WorkspacePanes";
import { useAccessWatch } from "./browser/useBrowserAccess";
import { PaneBoundary } from "./browser/PaneBoundary";

/** The toolbar, the address bar and the guest wiring load with the first page, not with the window. */
const BrowserPane = lazy(() => import("./browser/BrowserPane").then((m) => ({ default: m.BrowserPane })));

type BrowserTab = Extract<Tab, { kind: "browser" }>;
type BrowserMount = MountedPane & { tab: BrowserTab };

type Props = {
  panes: MountedPane[];
  sessions: Session[];
  onPatch: (workspaceId: string, tabId: string, patch: BrowserTabPatch) => void;
  onOpenTab: (workspaceId: string, tab: Tab, opts: { opener: string; background: boolean }) => void;
  onAdopt: (context: string, tab: Tab) => void;
  /**
   * Closes a tab in `context`'s strip as the person closing it does (close
   * order, saved stack, the daemon told). An agent's close_tab arrives here.
   * False when that strip holds no such tab. Until the app passes it, those
   * calls time out in main with an error.
   */
  onCloseTab?: (context: string, tabId: string) => boolean;
};

/** Main's half of close_tab, until the preload offers it; until then main hears no answer and says so. */
type CloseHost = {
  onCloseTab?: (cb: (request: CloseTabRequest) => void) => () => void;
  answerCloseTab?: (answer: CloseTabAnswer) => void;
};

const isBrowser = (pane: MountedPane): pane is BrowserMount => pane.tab.kind === "browser";

/** A session still at it, or waiting on the person mid-task: its workspace's pages are in use. */
const AT_WORK: ReadonlySet<SessionStatus> = new Set(["starting", "working", "needs-input"]);

/**
 * Every open page stays mounted, shown or not, like the terminals: a guest
 * that leaves the DOM loses its page. Hidden ones keep a live guest however
 * long they go unseen, until memory runs critically short; then they go cold,
 * one at a time, until looked at again.
 */
export function Browsers({ panes, sessions, onPatch, onOpenTab, onAdopt, onCloseTab }: Props) {
  const { prefs } = useBrowserPrefs();
  // Mounted for the life of the window: the requests to use the person's browser stay current.
  useAccessWatch();
  const browsers = panes.filter(isBrowser);
  const visible = browsers.find((pane) => pane.visible) ?? null;
  const visibleId = visible?.id ?? null;

  const [warm, setWarm] = useState<Warm>(() => new Map());
  const [shown, setShown] = useState<string | null>(null);
  if (shown !== visibleId) {
    setShown(visibleId);
    // The page going out of sight was in use until now, so its idle clock starts here.
    const used = [shown, visibleId].filter((id) => id !== null);
    setWarm((current) => touch(current, used, Date.now()));
  }
  const [pinned, setPinned] = useState<ReadonlySet<string>>(() => new Set());
  // A page with a download in flight keeps its guest: discarding it would cancel the download.
  const downloading = new Set(
    useDownloads().flatMap((info) => (isRunning(info) && info.webContentsId !== null ? [info.webContentsId] : [])),
  );
  const downloads = browsers.flatMap((pane) => {
    const id = pages.get(pane.tab.id).webContentsId;
    return id !== null && downloading.has(id) ? [pane.id] : [];
  });
  const ids = new Set(browsers.map((pane) => pane.id));
  // An incognito page saved no stack to come back from, so going cold would lose it.
  const incognito = browsers.flatMap((pane) => (pane.tab.incognito ? [pane.id] : []));
  // A tab an agent drives stays live wherever it is, like one with DevTools open.
  const held = useHeldTabs();
  // Unless the last launch died: the page an agent held may be what took the app down.
  const [safe, setSafe] = useState(true);
  useEffect(() => void safeStart().then(setSafe), []);
  const driven = safe ? [] : browsers.flatMap((pane) => (held.has(pane.tab.id) ? [pane.id] : []));
  const pinnedIds = new Set([...pinned, ...downloads, ...incognito, ...driven].filter((id) => ids.has(id)));
  const working = new Set(sessions.flatMap((s) => (AT_WORK.has(s.status) ? [s.workspaceId] : [])));
  const busy = new Set(browsers.flatMap((pane) => (working.has(pane.workspaceId) ? [pane.id] : [])));
  const live = liveGuests({ warm, visible: visibleId, pinned: pinnedIds });

  const active = () => (visible ? paneHandle(visible.tab.id) : undefined);
  // Bound only while a page fills the active tab, so ⌘[ and ⌘R mean nothing anywhere else.
  useCommands(
    visible
      ? {
          "browser-back": () => active()?.back(),
          "browser-forward": () => active()?.forward(),
          "browser-reload": () => active()?.reload(),
          "browser-hard-reload": () => active()?.hardReload(),
          "browser-focus-address": () => active()?.focusAddress(),
          "browser-devtools": () => active()?.toggleDevTools(),
          find: () => active()?.find(),
          "zoom-in": () => active()?.zoom(1),
          "zoom-out": () => active()?.zoom(-1),
          "zoom-reset": () => active()?.zoom(0),
        }
      : {},
  );

  // A guest swallows every pointer event over it, so a drag that starts in the
  // app (the sidebar's edge, a sortable row) would stall the moment it crossed
  // a page. While a button is held, pages let the pointer through.
  const hasPages = browsers.length > 0;
  useEffect(() => {
    if (!hasPages) return;
    const root = document.documentElement;
    const hold = (event: PointerEvent) => {
      if (event.button === 0) root.classList.add("crew-dragging");
    };
    const release = () => root.classList.remove("crew-dragging");
    window.addEventListener("pointerdown", hold, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerdown", hold, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", release);
      release();
    };
  }, [hasPages]);

  // A closed tab's live state goes with it. Runs after the pane's own cleanup, which writes to it last.
  const known = useRef(new Map<string, { workspaceId: string; envId: string }>());
  useEffect(() => {
    const now = new Map(browsers.map((pane) => [pane.tab.id, { workspaceId: pane.workspaceId, envId: pane.envId }]));
    for (const [id, { workspaceId, envId }] of known.current) {
      if (now.has(id)) continue;
      pages.drop(id);
      // Closing a tab takes it back from whoever drives it, and it stops being
      // anyone's default: an agent's next call finds no tab rather than reopening it.
      // The daemon of the tab's machine holds that, a remote one's included.
      void api.browserTabClosed(id, workspaceId, envId).catch(() => {});
    }
    known.current = now;
  });

  const latest = useRef({ panes, browsers, visible, onOpenTab, onAdopt, onCloseTab, ids, pinnedIds, busy });
  useEffect(() => {
    latest.current = { panes, browsers, visible, onOpenTab, onAdopt, onCloseTab, ids, pinnedIds, busy };
  });

  // Every so often, while the OS says memory is critical, one hidden page goes cold.
  useEffect(() => {
    if (!hasPages) return;
    let stopped = false;
    const tick = async () => {
      const pressure: MemoryPressure = (await browserHost()?.memoryPressure().catch(() => null)) ?? "normal";
      if (stopped) return;
      const { ids: open, visible: front, pinnedIds: inUse, busy: atWork } = latest.current;
      setWarm((current) =>
        sweep({
          warm: current,
          ids: open,
          visible: front?.id ?? null,
          pinned: inUse,
          busy: atWork,
          pressure,
          now: Date.now(),
        }),
      );
    };
    const timer = setInterval(() => void tick(), SWEEP_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [hasPages]);

  // An agent needs a tab live: pinning it builds its guest, which reports
  // itself to main on attach. A tab the window does not hold yet (made by
  // open_tab, or in a workspace not shown since launch) joins its strip first.
  useEffect(
    () =>
      browserHost()?.onMount((request) => {
        leases.summon(request.tab);
        const pane = latest.current.browsers.find((p) => p.tab.id === request.tab);
        if (!pane) {
          const page: Tab = { id: request.tab, kind: "browser", url: request.url, title: request.title };
          // The agent's machine is the page's: its localhost, and who hears it closed.
          whenSourced(leases, request.tab, (from) => {
            const tab = from ? placed({ ...page, machine: from }, null, [], request.context) : page;
            latest.current.onAdopt(request.context, tab);
            // A page the person asked to see in their own browser comes to the front; one the agent handed over waits behind.
            if (request.open && handoffs.take(request.url)) {
              latest.current.onOpenTab(request.context, tab, { opener: latest.current.visible?.tab.id ?? request.tab, background: false });
            }
          });
          return;
        }
        // Main lost track of a guest that is still up (a window reload); tell it again.
        const id = pages.get(request.tab).webContentsId;
        if (id !== null) browserHost()?.reportGuest(request.tab, id);
      }),
    [],
  );
  // An agent is done with a tab it opened: it goes the way the person's ⌘W would take it.
  useEffect(() => {
    const host = browserHost() as CloseHost | null;
    return host?.onCloseTab?.((request) => {
      const { browsers: open, onCloseTab: close } = latest.current;
      if (!close) return;
      const pane = open.find((p) => p.tab.id === request.tab);
      const context = pane?.workspaceId ?? request.context;
      if (!context) {
        host.answerCloseTab?.({ id: request.id, outcome: "gone" });
        return;
      }
      host.answerCloseTab?.({ id: request.id, outcome: close(context, request.tab) ? "closed" : "gone" });
    });
  }, []);
  useEffect(
    () =>
      browserHost()?.onOpenTab((request) => {
        const { panes: all, browsers: open, visible: front, onOpenTab: openTab } = latest.current;
        // A file's preview is no page of its own: its links open beside the tab on screen.
        const opener =
          open.find((pane) => pages.get(pane.tab.id).webContentsId === request.openerId) ??
          front ??
          all.find((pane) => pane.visible);
        if (!opener) return;
        const tab = newBrowserTab(request.url, request.incognito);
        openTab(opener.workspaceId, tab, { opener: opener.tab.id, background: request.background });
        // A tab opened behind the current one still loads, the way a middle-click does.
        setWarm((current) => touch(current, [paneId(opener.workspaceId, tab.id)], Date.now()));
      }),
    [],
  );

  // What main reports about the window's pages lands in the stores each page reads from.
  useEffect(() => {
    const host = browserHost();
    if (!host) return;
    void loadSitePermissions();
    const stops = [
      host.onDownload((info) => downloadStore.upsert(info)),
      host.onPrompt((prompt) => prompts.add(prompt)),
      host.onPromptGone((id) => prompts.remove(id)),
      host.onResponsive(({ webContentsId, hung }) => {
        const pane = latest.current.browsers.find((p) => pages.get(p.tab.id).webContentsId === webContentsId);
        if (pane) pages.update(pane.tab.id, { hung });
      }),
      host.onAgentInput((webContentsId) => shieldFocus(webContentsId)),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);

  const panesOut = browsers.map((pane) => {
    // A page an agent drives while you look elsewhere stays laid out, under
    // the pane on screen and behind a cover. A hidden guest draws nothing:
    // its screenshots never come, and clicks land on a page of no size.
    const staged = !pane.visible && held.has(pane.tab.id);
    return (
      <div
        key={pane.id}
        hidden={!pane.visible && !staged}
        inert={staged}
        aria-hidden={staged || undefined}
        className={staged ? "pointer-events-none absolute inset-0 -z-10" : "absolute inset-0"}
      >
        <PaneBoundary>
          <Suspense fallback={null}>
            <BrowserPane
              pageId={pane.tab.id}
              workspaceId={pane.workspaceId}
              envId={pane.envId}
              url={pane.tab.url}
              icon={pane.tab.icon ?? null}
              incognito={pane.tab.incognito === true}
              file={pane.tab.file ?? null}
              live={live.has(pane.id)}
              visible={pane.visible}
              searchTemplate={prefs.searchTemplate}
              sessions={sessions}
              onPatch={(patch) => onPatch(pane.workspaceId, pane.tab.id, patch)}
              onOpenFile={(url) => onOpenTab(pane.workspaceId, newBrowserTab(url), { opener: pane.tab.id, background: false })}
              onPinned={(on) =>
                setPinned((current) => {
                  if (current.has(pane.id) === on) return current;
                  const next = new Set(current);
                  if (on) next.add(pane.id);
                  else next.delete(pane.id);
                  return next;
                })
              }
            />
          </Suspense>
        </PaneBoundary>
        {staged && <div className="absolute inset-0 bg-canvas" />}
      </div>
    );
  });

  return (
    <>
      {panesOut}
    </>
  );
}
