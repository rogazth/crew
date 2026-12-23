// The composer's pieces. Composer.tsx keeps the logic and lays these out: the
// agent clip over it, the line under it and its sheets, the attach menu, the
// joined model chip, the context ring and the send button that turns into Stop.
import { Menu } from "@base-ui/react/menu";
import {
  ArrowUpIcon,
  LoaderIcon,
  AlarmClockIcon,
  AtSignIcon,
  ChevronUpIcon,
  GaugeIcon,
  GlobeIcon,
  GitBranchIcon,
  MessageCircleQuestionIcon,
  PaperclipIcon,
  PauseIcon,
  PlusIcon,
  ServerIcon,
  ShieldQuestionIcon,
  SlashIcon,
  SquareIcon,
  TriangleAlertIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { pickerKeyDown } from "../../chrome/promptKeys";
import { Button, PANEL, ROW } from "../../chrome/kit";
import { WorkOrb } from "../../chrome/WorkOrb";
import { sessionResume, turnStop } from "../../lib/api";
import { hostOf, type AccessRequest } from "../../lib/browser/access";
import type { PanelEntry } from "../../lib/backgroundPanel";
import { tokenCount, useContextMeter } from "../../lib/contextMeter";
import { providerLabel } from "../../lib/providers";
import { clock, dayLabel, dayName } from "../../lib/time";
import type { Session } from "../../lib/types";
import { span, useSeats, warningFor } from "../../lib/usage";
import { RAISED } from "../settings/ui";
import { useChatActions } from "./context";
import { branchOf, useWhere, type Where } from "./where";

/** Something an agent needs of the user: it waits on an answer, or it failed and nobody has looked. */
export type AgentNoticeItem = {
  key: string;
  /** Its row in the panel, when it is one this chat started; one deeper down opens by its id. */
  entry?: PanelEntry;
  sessionId: string;
  name: string;
  asks: "question" | "approval" | "browser" | "failed";
  /** An approval, answerable from the clip. */
  approval?: { requestId: number; title: string };
  /** A request to use the user's browser, answerable from the clip. */
  access?: AccessRequest;
};

/** The chat's agents, as the clip over the prompt draws them. */
export type AgentsLine = {
  notices: readonly AgentNoticeItem[];
  /** Everyone this chat has started. */
  agents: readonly PanelEntry[];
  working: number;
  /** There is someone to list: the line under the prompt offers the list. */
  any: boolean;
  /** The right panel is showing the list. */
  open: boolean;
  /** Opens the agent a notice is about: where its card is, when this chat does not draw it. */
  onOpenNotice: (notice: AgentNoticeItem) => void;
  /** Allows or denies what a notice asks, from the clip: an approval or a request for the user's browser. */
  onDecide: (notice: AgentNoticeItem, allow: boolean) => void;
  onToggleList: () => void;
};

type Tone = "warning" | "danger";
const SOFT: Record<Tone, string> = { warning: "bg-warning/16 text-warning", danger: "bg-danger/14 text-danger" };

/** A tone in a soft disc. */
function Disc({ tone, icon: Glyph, size = 18 }: { tone: Tone; icon: LucideIcon; size?: number }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-full ${SOFT[tone]}`} style={{ width: size, height: size }}>
      <Glyph strokeWidth={2.5} style={{ width: size * 0.62, height: size * 0.62 }} aria-hidden />
    </span>
  );
}

/** The one word that does something about a row. */
export function ActionWord({ children, onClick, disabled = false, plain = false }: { children: ReactNode; onClick: () => void; disabled?: boolean; /** No underline on hover. */ plain?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={`flex h-7 shrink-0 items-center rounded-md px-2 text-[12.5px] font-medium whitespace-nowrap text-info disabled:opacity-50 ${plain ? "" : "hover:underline"}`}
    >
      {children}
    </button>
  );
}

type SummaryPart = { kind: "working" | "need" | "failed"; text: string };

/** Where the clip lives: a line of no height on the prompt's top edge, the clip above it. */
export function ClipDock({ children, ...rest }: ComponentProps<"div">) {
  return <div {...rest} className="ds-clip-dock">{children}</div>;
}

/** How long the clip keeps its last line when its counts drop to nothing. */
const CLIP_HOLD_MS = 900;

/** "1 agent working", "3 agents need you", "1 agent failed": what there is, in that order. */
function agentsSummary(working: number, need: number, failed: number): SummaryPart[] {
  const agents = (n: number) => `${n} ${n === 1 ? "agent" : "agents"}`;
  const parts: SummaryPart[] = [];
  if (working > 0) parts.push({ kind: "working", text: `${agents(working)} working` });
  if (need > 0) parts.push({ kind: "need", text: `${agents(need)} ${need === 1 ? "needs" : "need"} you` });
  if (failed > 0) parts.push({ kind: "failed", text: `${agents(failed)} failed` });
  return parts;
}

/**
 * On the prompt's top edge while any agent works or is owed a look: how many
 * work, how many need the person, how many failed, in that order. The mark
 * says the most pressing: what asks, then what failed, else the orb.
 *
 * What the person can decide from here (an approval, a request for their
 * browser) opens the clip upward into a row each, with Deny and Allow: a click
 * on the line opens it and closes it. A question is answered where it was
 * asked: its row opens the agent in the right panel. With nothing to decide,
 * a click opens the oldest that asks, else the one that failed, else the list.
 *
 * It takes no room: it rises from behind the prompt's top edge, on a spring,
 * over the foot of the transcript, and sinks back behind it, so nothing moves
 * as it comes or goes, and it opens upward over the transcript. A count that
 * drops to nothing for a moment (an agent between working and asking, its
 * status ahead of its event) holds the last line a beat instead of sinking and
 * rising again.
 */
export function AgentsClip({ line, idle }: { line: AgentsLine; /** What the clip says while no agent has it. */ idle?: ReactNode }) {
  const live = line.notices.length > 0 || line.working > 0;
  const [last, setLast] = useState(line);
  const [lingering, setLingering] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (live && last !== line) setLast(line);
  useEffect(() => {
    if (live) return setLingering(false);
    setLingering(true);
    const timer = setTimeout(() => setLingering(false), CLIP_HOLD_MS);
    return () => clearTimeout(timer);
  }, [live]);
  const shown = live ? line : lingering ? last : null;
  const notices = shown?.notices ?? [];
  const working = shown?.working ?? 0;
  const asking = notices.filter((one) => one.asks !== "failed");
  const decidable = asking.some(isDecidable);
  // Nothing left to decide: it closes by itself, and opens closed next time.
  if (expanded && !decidable) setExpanded(false);
  if (notices.length === 0 && working === 0) return idle ?? <ClipDock><div aria-hidden className="ds-clip" data-empty /></ClipDock>;
  const { open } = line;
  const failed = notices.filter((one) => one.asks === "failed");
  const [first] = asking.length > 0 ? asking : failed;
  const parts = agentsSummary(working, asking.length, failed.length);
  const Mark = asking.length > 0 ? MessageCircleQuestionIcon : TriangleAlertIcon;
  // What can be decided here opens the rows; else the oldest that asks opens where its card is; else the list.
  const go = () => (decidable ? setExpanded((was) => !was) : first ? line.onOpenNotice(first) : line.onToggleList());
  return (
    <ClipDock>
      <div
        data-agent-clip
        {...(first ? { "data-notice": "" } : {})}
        {...(expanded ? { "data-expanded": "" } : {})}
        className={`ds-clip ${open ? "ds-clip-on" : ""}`}
      >
        {decidable && (
          <div className="ds-clip-rows" aria-hidden={!expanded} inert={!expanded}>
            <ul aria-label="Agents that need you" className="min-h-0 overflow-y-auto px-1 pt-1">
              {asking.map((notice) => (
                <NoticeRow key={notice.key} notice={notice} line={line} />
              ))}
            </ul>
          </div>
        )}
        <button
          type="button"
          {...(decidable ? { "aria-expanded": expanded } : { "aria-expanded": open })}
          {...(first ? { "data-agent-notice": "" } : { "data-agents-working": "" })}
          onClick={go}
          className="flex h-[30px] w-full min-w-0 shrink-0 items-center gap-2 rounded-md px-2 text-left whitespace-nowrap transition-colors hover:text-text"
        >
          {first ? (
            // The colour is the mark's alone: the words stay the line's own.
            <Mark aria-hidden className={`size-3.5 shrink-0 ${asking.length > 0 ? "text-warning" : "text-danger"}`} />
          ) : (
            <WorkOrb state="breathing" label="Working" />
          )}
          <span className="min-w-0 flex-1 truncate">
            {parts.map((part, i) => (
              <span key={part.kind}>
                {i > 0 ? ", " : ""}
                {part.text}
              </span>
            ))}
          </span>
          {decidable && <ChevronUpIcon aria-hidden className="ds-clip-chevron size-3.5 shrink-0 text-icon" />}
        </button>
      </div>
    </ClipDock>
  );
}

/** Whether the clip can decide what a notice asks: an approval with its card's id, or a request for the user's browser. */
function isDecidable(notice: AgentNoticeItem): boolean {
  return notice.approval !== undefined || notice.access !== undefined;
}

const NOTICE_ICONS: Record<Exclude<AgentNoticeItem["asks"], "failed">, LucideIcon> = {
  approval: ShieldQuestionIcon,
  browser: GlobeIcon,
  question: MessageCircleQuestionIcon,
};

/** What a notice asks, after the agent's name. */
function noticeText(notice: AgentNoticeItem): string {
  if (notice.access) return `wants to use your browser on ${hostOf(notice.access.url) || notice.access.url}`;
  if (notice.approval) return notice.approval.title ? `wants to run ${notice.approval.title}` : "wants your approval";
  return notice.asks === "question" ? "asked you something" : "wants your approval";
}

/** One agent that needs the person: its name and what it asks open it; Deny and Allow answer it, with a click only. */
function NoticeRow({ notice, line }: { notice: AgentNoticeItem; line: AgentsLine }) {
  const Glyph = NOTICE_ICONS[notice.asks === "failed" ? "question" : notice.asks];
  const what = noticeText(notice);
  return (
    <li data-clip-row className="flex h-8 min-w-0 items-center gap-1.5 pr-1">
      <button
        type="button"
        title={`${notice.name} ${what}`}
        onClick={() => line.onOpenNotice(notice)}
        className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left transition-colors hover:text-text"
      >
        <Glyph aria-hidden className="size-3.5 shrink-0 text-warning" />
        <span className="min-w-0 truncate">
          <span className="text-text">{notice.name}</span> {what}
        </span>
      </button>
      {isDecidable(notice) && (
        <span className="flex shrink-0 items-center gap-1">
          <Button size="sm" className="h-6 px-2 text-[12px]" onClick={() => line.onDecide(notice, false)}>
            Deny
          </Button>
          <Button size="sm" variant="primary" className="h-6 px-2 text-[12px]" onClick={() => line.onDecide(notice, true)}>
            Allow
          </Button>
        </span>
      )}
    </li>
  );
}

/** In the line under the prompt, beside Connectors: the way to everyone this chat has started. The clip says when to look. */
export function SubAgentsSegment({ line }: { line: AgentsLine }) {
  if (!line.any) return null;
  return <StatusSegment data-agents-segment icon={WorkflowIcon} label="Subagents" open={line.open} onClick={line.onToggleList} />;
}

/** A segment of the line under the prompt. Its label leaves first when the pane narrows. */
export function StatusSegment({
  ref,
  icon: Glyph,
  label,
  short,
  dot,
  open,
  ...button
}: {
  ref?: Ref<HTMLButtonElement>;
  icon: LucideIcon;
  label: string;
  short?: string;
  dot?: "running" | "warning" | "danger" | undefined;
  open: boolean;
} & Omit<ComponentProps<"button">, "ref">) {
  return (
    <button ref={ref} type="button" aria-label={label} aria-expanded={open} {...button} className={`flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 transition-colors hover:bg-hover hover:text-text ${open ? "bg-hover text-text" : ""}`}>
      <span className="relative">
        <Glyph className="size-3.5" aria-hidden />
        {dot === "running" && <span data-status-dot={dot} className="crew-bg-dot absolute -top-0.5 -right-0.5 ring-1 ring-canvas" aria-hidden />}
        {(dot === "warning" || dot === "danger") && <span data-status-dot={dot} className={`absolute -top-0.5 -right-0.5 size-1.5 rounded-full ring-1 ring-canvas ${dot === "danger" ? "bg-danger" : "bg-warning"}`} aria-hidden />}
      </span>
      <span className="hidden @md:inline">{label}</span>
      {short && <span className="tabular-nums @md:hidden">{short}</span>}
    </button>
  );
}

/**
 * A sheet over the composer, as wide as the clip. It takes the keyboard when it
 * opens, so the next Tab lands in it. A click outside closes it; Esc also hands
 * the keyboard back: to the segment that opened it from the keyboard, else to
 * the prompt.
 */
export function useStatusSheet(shown: boolean, onClose: () => void, onEscape: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const byKey = useRef(false);
  useEffect(() => {
    if (shown) box.current?.focus({ preventScroll: true });
  }, [shown]);
  useEffect(() => {
    if (!shown) return;
    const down = (event: MouseEvent) => {
      const target = event.target as Node;
      if (box.current?.contains(target) || trigger.current?.contains(target)) return;
      onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
      if (byKey.current) trigger.current?.focus();
      else onEscape();
    };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [shown, onClose, onEscape]);
  /** A click with no pointer behind it came from the keyboard. */
  const opened = (event: { detail: number }) => {
    byKey.current = event.detail === 0;
  };
  return { box, trigger, opened };
}

export function StatusSheet({ ref, title, action, children, ...rest }: { ref: Ref<HTMLDivElement>; title?: string; action?: ReactNode; children: ReactNode } & Omit<ComponentProps<"div">, "ref" | "title">) {
  return (
    <div ref={ref} tabIndex={-1} {...rest} className="absolute inset-x-[42px] bottom-full z-20 mb-2 flex max-h-[min(50vh,320px)] flex-col overflow-y-auto overscroll-contain rounded-[14px] bg-surface p-1.5 shadow-float ring-1 ring-border outline-none">
      {title && (
        <div className="flex h-7 shrink-0 items-center pl-2 text-[12px] font-medium text-text-muted">
          {title}
          <span className="flex-1" />
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

/** The plan limit close to running out on the account the session's workspace runs on, if any. */
function useQuota(provider: string, workspaceId: string) {
  const [seat] = useSeats(workspaceId, [provider]);
  const hit = seat?.reading ? warningFor([seat.reading], provider) : null;
  if (!hit) return null;
  const { window } = hit;
  return { name: `${window.label} limit`, used: window.used, resets: window.resetsIn !== null ? span(window.resetsIn) : null, danger: window.used >= 95 };
}

/** At the line's right when a plan limit is close, so a long turn does not start into a wall. */
export function QuotaSegment({ provider, workspaceId }: { provider: string; workspaceId: string }) {
  const quota = useQuota(provider, workspaceId);
  const { openUsage } = useChatActions();
  if (!quota) return null;
  return (
    <button type="button" data-quota title={quota.resets ? `Resets in ${quota.resets}` : undefined} onClick={openUsage} className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 transition-colors hover:bg-hover hover:text-text">
      <GaugeIcon className={`size-3.5 ${quota.danger ? "text-danger" : "text-warning"}`} aria-hidden />
      <span className="hidden @lg:inline">{quota.name}</span>
      <span className="tabular-nums">{quota.used}%</span>
    </button>
  );
}

/**
 * Closes the transcript while nothing but the user wakes the session: it has
 * had 20 turns in a row without them. Resume, or writing, starts the count over.
 */
export function PausedRow({ sessionId }: { sessionId: string }) {
  return (
    <div data-paused-row role="status" title="Messages still arrive but won't start a turn." className={`flex h-10 min-w-0 items-center gap-2.5 rounded-xl pr-1.5 pl-2.5 text-[12.5px] whitespace-nowrap ${RAISED}`}>
      <Disc tone="warning" icon={PauseIcon} size={20} />
      <span className="min-w-0 truncate font-medium text-text">Paused after 20 turns without you</span>
      <span className="flex-1" />
      <ActionWord onClick={() => void sessionResume(sessionId).catch(() => {})}>Resume</ActionWord>
    </div>
  );
}

export const wakesBySelf = (session: Session): boolean => Boolean(session.limitUntil || session.wakesAt);

/**
 * Closes the transcript of a session that goes on by itself later: its plan's
 * limit cut its turn, or it asked to be woken. Cancel leaves it to the user,
 * and writing to it does not wait for the time.
 */
export function WakesRow({ session }: { session: Session }) {
  const limited = session.limitUntil ?? null;
  const at = limited ?? session.wakesAt ?? 0;
  const when = dayName(at) === "Today" ? clock(at) : dayLabel(at);
  return (
    <div data-wakes-row role="status" title={limited ? "It carries on by itself when the limit resets." : "It asked to be woken then."} className={`flex h-10 min-w-0 items-center gap-2.5 rounded-xl pr-1.5 pl-2.5 text-[12.5px] whitespace-nowrap ${RAISED}`}>
      {limited ? <Disc tone="warning" icon={PauseIcon} size={20} /> : <AlarmClockIcon className="mx-0.5 size-4 shrink-0 text-text-muted" aria-hidden />}
      <span className="shrink-0 font-medium text-text">{limited ? `Paused until ${when}` : `Wakes at ${when}`}</span>
      {limited && <span className="min-w-0 truncate text-text-muted">Carries on by itself</span>}
      <span className="flex-1" />
      <ActionWord onClick={() => void turnStop(session.id).catch(() => {})}>Cancel</ActionWord>
    </div>
  );
}

/** The machine a session runs on, at the status line's left, when it is not this one. */
export function RemoteSegment({ where, hidePlace = false }: { where: Where; hidePlace?: boolean }) {
  // Where it runs is the tab's and the sidebar's to say; the line only adds a remote machine.
  if (!where.remote || hidePlace) return null;
  return (
    <span className="ds-tag" title={`Runs on ${where.machine}`}>
      <ServerIcon />
      <span>{where.machine}</span>
    </span>
  );
}

/** The worktree a session works in, at the status line's left: its branch, when it is one worth naming. */
export function WorktreeSegment({ session }: { session: Session }) {
  const branch = branchOf(useWhere(session));
  if (!branch) return null;
  return (
    <span className="flex min-w-0 shrink items-center gap-1 pl-2 text-text-muted" title={`Worktree: ${branch}`}>
      <GitBranchIcon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{branch}</span>
    </span>
  );
}

/** The remote badge for a session's status line: reads where it runs itself, so the shipped composer never asks. */
export function SessionRemoteSegment({ session, hidePlace = false }: { session: Session; hidePlace?: boolean }) {
  const where = useWhere(session);
  return <RemoteSegment where={where} hidePlace={hidePlace} />;
}

/** The plus: attach, mention, command. Each one does what typing would. */
export function AttachMenu({
  onAttach,
  onMention,
  onCommand,
}: {
  onAttach: () => void;
  onMention: () => void;
  onCommand: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      <Menu.Trigger aria-label="Add to the message" title="Attach, mention or run a command" className="ds-icon-btn">
        <PlusIcon className="size-[18px]" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={6} className="z-50">
          <Menu.Popup className={PANEL} onKeyDown={(event) => pickerKeyDown(event, null, () => setOpen(false))}>
            <Menu.Item className={ROW} onClick={onAttach}>
              <PaperclipIcon className="size-4 text-icon" />
              <span className="flex-1">Files and images</span>
            </Menu.Item>
            <Menu.Item className={ROW} onClick={onMention}>
              <AtSignIcon className="size-4 text-icon" />
              <span className="flex-1">Mention</span>
              <kbd className="font-sans text-[11px] text-text-muted">@</kbd>
            </Menu.Item>
            <Menu.Item className={ROW} onClick={onCommand}>
              <SlashIcon className="size-4 text-icon" />
              <span className="flex-1">Run a command</span>
              <kbd className="font-sans text-[11px] text-text-muted">/</kbd>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

const R = 7;
const C = 2 * Math.PI * R;

/**
 * How full the context window is, as a ring by the send button; the numbers
 * on hover. Nothing until the CLI has reported a window.
 */
export function ContextRing({ sessionId, provider }: { sessionId: string; provider: string }) {
  const reading = useContextMeter(sessionId);
  if (!reading?.window) return null;
  const share = Math.min(1, reading.used / reading.window);
  const percent = Math.round(share * 100);
  const label = providerLabel(provider);
  return (
    <span data-context-meter tabIndex={0} className="ds-ring" {...(share >= 0.8 ? { "data-full": "" } : {})} aria-label={`Context ${percent}% full`}>
      <svg viewBox="0 0 18 18" className={`size-[18px] -rotate-90 ${reading.stale ? "opacity-50" : ""}`} aria-hidden>
        <circle cx="9" cy="9" r={R} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
        <circle
          cx="9"
          cy="9"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray={`${share * C} ${C}`}
          strokeLinecap="round"
          className="transition-[stroke-dasharray] duration-500"
        />
      </svg>
      <span className="text-[11px] tabular-nums">{percent}%</span>
      <span className="ds-ring-card">
        <span className="flex items-baseline justify-between text-[12px] text-text-muted">
          <span>Context window</span>
          <span className="tabular-nums">{percent}%</span>
        </span>
        <span className="mt-1 block text-[15px] font-medium tabular-nums">
          {tokenCount(reading.used)} <span className="text-[12.5px] font-normal text-text-muted">of {tokenCount(reading.window)}</span>
        </span>
        <span className="mt-2.5 block h-1 w-full overflow-hidden rounded-full bg-hairline">
          <span className="block h-full rounded-full bg-text-muted" style={{ width: `${share * 100}%` }} />
        </span>
        <span className="mt-2 block text-[11.5px] leading-4 text-text-muted">
          {reading.stale
            ? "From before the last compaction. Updates on the next answer."
            : reading.autoCompactAt
              ? `Auto-compacts at ${tokenCount(reading.autoCompactAt)}.`
              : `${label} auto-compacts near the limit.`}
        </span>
      </span>
    </span>
  );
}

/** The one round button: Send, or Stop with the arc turning around it while a turn runs. */
export function SendButton({
  stopping,
  pending = false,
  onCancel,
  canSend,
  label,
  title,
  stopTitle,
  onStop,
}: {
  stopping: boolean;
  /** Sent, and waiting on the files still uploading: it spins until they land, and a click cancels the send. */
  pending?: boolean;
  onCancel?: () => void;
  canSend: boolean;
  label: string;
  title: string;
  stopTitle: string;
  onStop: () => void;
}) {
  // The glyph pops when Send and Stop trade places, not when a chat first draws it.
  const [was, setWas] = useState(stopping);
  const [swapped, setSwapped] = useState(false);
  if (was !== stopping) {
    setWas(stopping);
    setSwapped(true);
  }
  const pop = swapped ? { "data-swapped": "" } : {};
  return stopping ? (
    <button key="stop" type="button" data-stop {...pop} onClick={onStop} aria-label="Stop" title={stopTitle} className="ds-send">
      <SquareIcon className="size-3 fill-current" />
    </button>
  ) : (
    pending ? (
      <button key="pending" type="button" data-pending onClick={onCancel} aria-label="Cancel sending" title={title} className="ds-send">
        <LoaderIcon className="size-4 animate-spin" strokeWidth={2.25} />
      </button>
    ) : (
      <button key="send" type="submit" {...pop} disabled={!canSend} aria-label={label} title={title} className="ds-send">
        <ArrowUpIcon className="size-[18px]" strokeWidth={2.25} />
      </button>
    )
  );
}
