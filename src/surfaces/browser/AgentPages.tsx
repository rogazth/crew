import { GlobeIcon, LoaderCircleIcon, SmartphoneIcon } from "lucide-react";
import { useEffect, useState, type Ref } from "react";
import { Button } from "../../chrome/kit";
import * as api from "../../lib/api";
import { pageHost, pageLabel, pagesOf, usedAgo, type AgentPage, type PageGroup } from "../../lib/browser/agentPages";
import type { PanelEntry } from "../../lib/backgroundPanel";
import { linkOf, LOCAL } from "../../lib/client/registry";
import type { Session } from "../../lib/types";
import { ActionWord, StatusSegment, useStatusSheet } from "../chat/ComposerParts";
import { SiteIcon } from "../chat/SiteIcon";
import { closeAgentPage, closeSessionPages, showInMyBrowser, useAgentPages } from "./useAgentPages";

/** How often a preview on screen asks for the page again. */
const PREVIEW_MS = 1500;

const plural = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

/**
 * On the line under the prompt, beside the session's processes and
 * sub-agents: the pages it (and the sub-agents it started) has open in its
 * own browser, the one nobody sees. Absent while there are none. Its sheet
 * lists them, shows the one picked as it is now, and hands a page to the
 * person's own browser or closes it.
 */
export function AgentPagesSegment({ session, agents }: { session: Session; agents?: readonly PanelEntry[] | undefined }) {
  const all = useAgentPages();
  const ids = [session.id, ...(agents ?? []).flatMap((entry) => (entry.source.type === "session" ? [entry.source.id] : []))];
  const groups = pagesOf(all, ids);
  const pages = groups.flatMap((group) => group.pages);
  const [open, setOpen] = useState(false);
  const shown = open && pages.length > 0;
  const close = () => setOpen(false);
  const { box, trigger, opened } = useStatusSheet(shown, close, close);
  if (pages.length === 0) return null;
  return (
    <>
      <StatusSegment
        ref={trigger}
        data-agent-pages
        icon={GlobeIcon}
        label={plural(pages.length)}
        short={String(pages.length)}
        dot={pages.some((page) => page.loading) ? "running" : undefined}
        open={shown}
        title={`${plural(pages.length)} in its own browser`}
        onClick={(event) => {
          opened(event);
          setOpen(!open);
        }}
      />
      {shown && <PagesSheet ref={box} groups={groups} />}
    </>
  );
}

/** "on Sandbox" for a page on another machine; nothing for this Mac. */
function machineOf(env: string): string | null {
  return env === LOCAL ? null : (linkOf(env)?.name ?? env);
}

function PagesSheet({ ref, groups }: { ref: Ref<HTMLDivElement>; groups: PageGroup[] }) {
  const pages = groups.flatMap((group) => group.pages);
  const [picked, setPicked] = useState<string | null>(pages[0]?.tab ?? null);
  const page = pages.find((entry) => entry.tab === picked) ?? null;
  const now = useMinute();
  const several = groups.length > 1;
  const closeAll = () => {
    for (const group of groups) if (group.sessionId) void closeSessionPages(group.sessionId, group.pages[0]?.env ?? LOCAL).catch(() => {});
  };
  return (
    <div
      ref={ref}
      tabIndex={-1}
      data-agent-pages-sheet
      className="absolute inset-x-[42px] bottom-full z-20 mb-2 flex max-h-[min(80vh,680px)] flex-col overflow-hidden rounded-[14px] bg-surface p-1.5 text-[13px] text-text shadow-float ring-1 ring-border outline-none"
    >
      <div className="flex h-7 shrink-0 items-center pl-2 text-[12px] font-medium text-text-muted">
        In its own browser
        <span className="flex-1" />
        <ActionWord onClick={closeAll}>Close all</ActionWord>
      </div>
      {/* The list scrolls on its own, so the page picked stays in sight under it however many there are. */}
      <div role="listbox" aria-label="Pages" className="flex max-h-[min(30vh,252px)] min-h-9 shrink flex-col overflow-y-auto overscroll-contain">
        {groups.map((group) => (
          <div key={group.sessionId ?? group.name} role="group" aria-label={group.name} className="flex flex-col">
            {several && (
              <div className="truncate px-2 pt-2 pb-1 text-[12px] text-text-muted">
                {group.name}
                {machineOf(group.pages[0]?.env ?? LOCAL) && ` on ${machineOf(group.pages[0]?.env ?? LOCAL)}`}
              </div>
            )}
            {group.pages.map((entry) => (
              <PageRow key={entry.tab} page={entry} now={now} selected={entry.tab === picked} onPick={() => setPicked(entry.tab)} />
            ))}
          </div>
        ))}
      </div>
      <Preview page={page} picked={picked} />
    </div>
  );
}

/** The time, a minute at a time: "4 min ago" reads from it. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function PageRow({ page, now, selected, onPick }: { page: AgentPage; now: number; selected: boolean; onPick: () => void }) {
  const host = pageHost(page.url);
  return (
    <div
      role="option"
      aria-selected={selected}
      data-agent-page={page.tab}
      title={page.url}
      onClick={onPick}
      className={`flex h-9 min-w-0 shrink-0 cursor-default items-center gap-2.5 rounded-lg px-2 ${selected ? "bg-hover" : "hover:bg-hover"}`}
    >
      <span className="grid size-4 shrink-0 place-items-center text-icon [&_.crew-site-icon]:size-4">
        <SiteIcon url={page.url} globe />
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="min-w-0 truncate">{pageLabel(page)}</span>
        {page.title.trim() && host && <span className="hidden min-w-0 shrink-[3] truncate text-[12px] text-text-muted @md:inline">{host}</span>}
      </span>
      {page.identity && (
        <span className="max-w-24 shrink-0 truncate rounded-md bg-card px-1.5 text-[11.5px] leading-5 text-text-muted" title={`Signed in as ${page.identity}`}>
          {page.identity}
        </span>
      )}
      {page.device === "mobile" && <SmartphoneIcon aria-label="Phone" className="size-3.5 shrink-0 text-icon" />}
      <span className="w-16 shrink-0 text-right text-[12px] text-text-muted tabular-nums">
        {page.loading ? <LoaderCircleIcon aria-label="Loading" className="ml-auto size-3.5 animate-spin" /> : usedAgo(page.lastUsedAt, now)}
      </span>
    </div>
  );
}

type Frame = { src: string; width: number; height: number };

/**
 * What the page shows now, asked for again every 1.5 s while it is on screen
 * and the window is in front. The last frame stays until the next arrives.
 */
function usePreview(page: AgentPage | null): { frame: Frame | null; failed: boolean } {
  const [state, setState] = useState<{ tab: string; frame: Frame | null; failed: boolean } | null>(null);
  const tab = page?.tab ?? null;
  const env = page?.env ?? LOCAL;
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- the cleanup below stops the loop and clears its timer
  useEffect(() => {
    if (!tab) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) return;
      // A window in the background, or hidden, asks for nothing: nobody is looking.
      if (document.hasFocus() && !document.hidden) {
        try {
          const shot = await api.agentBrowserPreview(tab, env);
          if (stopped) return;
          setState({ tab, frame: { src: `data:${shot.mimeType};base64,${shot.data}`, width: shot.width, height: shot.height }, failed: false });
        } catch {
          if (stopped) return;
          setState((current) => ({ tab, frame: current?.tab === tab ? current.frame : null, failed: true }));
        }
      }
      if (!stopped) timer = setTimeout(() => void tick(), PREVIEW_MS);
    };
    void tick();
    // Back in front: a fresh frame at once rather than at the next tick.
    const back = () => {
      clearTimeout(timer);
      void tick();
    };
    window.addEventListener("focus", back);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("focus", back);
    };
  }, [tab, env]);
  const mine = state && state.tab === tab ? state : null;
  return { frame: mine?.frame ?? null, failed: mine?.failed ?? false };
}

function Preview({ page, picked }: { page: AgentPage | null; picked: string | null }) {
  const { frame, failed } = usePreview(page);
  if (!page) {
    return (
      <div className="mt-1.5 flex h-24 shrink-0 items-center justify-center rounded-lg bg-card text-[12px] text-text-muted">
        {picked ? "This page was closed." : "Pick a page to see it."}
      </div>
    );
  }
  const mobile = page.device === "mobile";
  return (
    <div className="mt-1.5 flex shrink-0 flex-col gap-2 rounded-lg bg-card p-2">
      <div className="relative flex min-h-24 items-center justify-center">
        {frame ? (
          <img
            src={frame.src}
            alt={`What ${pageLabel(page)} shows now`}
            draggable={false}
            style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
            className={`block max-h-[260px] max-w-full bg-canvas object-contain object-top select-none ${
              mobile ? "rounded-[14px] ring-[5px] ring-border-strong" : "rounded-md ring-1 ring-hairline"
            } ${failed ? "opacity-60" : ""}`}
          />
        ) : (
          <span className="flex h-24 items-center gap-2 text-[12px] text-text-muted">
            {failed ? (
              "No preview right now."
            ) : (
              <>
                <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
                Loading preview
              </>
            )}
          </span>
        )}
        {frame && (
          <span className="pointer-events-none absolute top-1.5 right-1.5 rounded-full bg-surface/90 px-2 py-0.5 text-[11.5px] text-text-muted shadow-sm">
            View only
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[12px] text-text-muted" title={page.url}>
          {page.url}
        </span>
        <Button size="sm" variant="ghost" onClick={() => void closeAgentPage(page).catch(() => {})}>
          Close
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void showInMyBrowser(page).catch(() => {})}>
          Open in my browser
        </Button>
      </div>
    </div>
  );
}
