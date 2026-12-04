/**
 * How orchestration reads in a transcript: a beat in the middle of the chat that
 * says who did what to whom (Beat.tsx), and nothing of what was said. A native
 * subagent and a Crew subagent are the same beat. The words are read where they
 * were said: an agent's thread, or a pair's conversation. Inside an agent's own
 * thread the letters are that thread's words, so they stay drawn in full.
 */
import {
  CheckIcon,
  CircleStopIcon,
  EyeIcon,
  HandIcon,
  InfoIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PencilIcon,
  SendIcon,
  SquareIcon,
  Trash2Icon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { lazy, memo, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { messagedBy } from "../../lib/letterGroups";
import type { Block } from "../../lib/blocks";
import { botLabel } from "../../lib/botNames";
import { checkpointOf, letterIdOf, resolveParty, USER, type ThreadBlock } from "../../lib/letters";
import { opener, peerOf, relOf, standingOf, type Ev, type NoteBeatOf, type Standing } from "../../lib/orchestrationEvents";
import { clock } from "../../lib/time";
import {
  controlOf,
  exitedless,
  nativeName,
  nativeReport,
  sentOf,
  startedOf,
  waitedReport,
  startedSession,
  type Started,
} from "../../lib/orchestration";
import type { CrewTarget } from "../../lib/protocol";
import { agentDetail, entryOfCall, resumesEntry } from "../../lib/subagent";
import { useChatActions, useChatSession, useLetterScope, useOrchCtx, WorkContext } from "./context";
import { Note, UserMessage } from "./Message";
import { Beat, type Peer } from "./Beat";
import { AgentMark, Mention } from "./Mention";
import { peerTarget } from "./mentionTarget";
import { FailedCross, StepLine, StepNode, STEP_ROW } from "./StepLine";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { StatusDot } from "../../chrome/StatusDot";

/** streamdown is half a megabyte: a long text loads it when it is first drawn. */
const Markdown = lazy(() => import("./Markdown").then((m) => ({ default: m.Markdown })));

function usePeer(id: string | undefined, name: string, provider?: string): Peer {
  const { sessions } = useLetterScope();
  return peerOf(sessions, id, name, provider);
}

/** The chat's owner, as a beat names it. */
function useOwnerPeer(): Peer | undefined {
  const { owner, sessions } = useLetterScope();
  return owner ? peerOf(sessions, owner.id, owner.name) : undefined;
}

/** The words of a report row, whichever kind brought it. */
function reportText(block: Block): string {
  return nativeReport(block) ?? waitedReport(block) ?? exitedless(block);
}

/**
 * A native subagent's call, whichever CLI ran it: `[mark] Explore started`.
 * It opens the subagent's thread; one the work list has lost shows what it was asked.
 * With its report right after it (`done`), the two are one beat: `Explore finished`.
 */
export const SubagentCall = memo(function SubagentCall({ block, marked, done }: { block: Block; marked: string | null; done?: Block | undefined }) {
  const entries = useContext(WorkContext);
  const { sessions, owner } = useLetterScope();
  const { openAgent } = useChatActions();
  const detail = agentDetail(block);
  if (!detail) return null;
  const entry = entryOfCall(entries, block);
  // A call that goes on with a subagent an earlier call started has its own steps and state: the entry is the whole subagent's.
  const resumed = resumesEntry(entry, block);
  const provider = entry?.provider ?? sessions.find((row) => row.id === owner?.id)?.provider;
  const peer: Peer = { name: nativeName(detail), provider };
  const asked = detail.prompt ?? detail.description ?? "";
  return (
    <Beat
      id={block.id}
      marked={marked}
      start
      first={peer}
      verb={done ? "finished" : resumed ? "resumed" : "started"}
      onOpen={entry ? () => openAgent(entry.id) : undefined}
      peek={done ? { title: `What ${peer.name} reported`, text: reportText(done) } : asked ? { title: `What ${peer.name} was asked`, text: asked } : undefined}
    />
  );
});

/** A native subagent's report, drawn where it landed after the call. */
export const SubagentReport = memo(function SubagentReport({ block }: { block: Block }) {
  const entries = useContext(WorkContext);
  const { sessions, owner } = useLetterScope();
  const { openAgent } = useChatActions();
  const detail = agentDetail(block);
  const report = nativeReport(block);
  if (!detail || !report) return null;
  const entry = entryOfCall(entries, block);
  const provider = entry?.provider ?? sessions.find((row) => row.id === owner?.id)?.provider;
  const peer: Peer = { name: nativeName(detail), provider };
  return (
    <Beat
      report
      first={peer}
      verb="finished"
      onOpen={entry ? () => openAgent(entry.id) : undefined}
      peek={{ title: `What ${peer.name} reported`, text: report }}
    />
  );
});

/**
 * A Crew call that started something: `delegate` is a subagent, `start_session`
 * a session, `start_sessions` several, a beat each. The prompt is the session's
 * first letter, at the top of its thread.
 */
export const StartedRow = memo(function StartedRow({ block, marked, done }: { block: Block; marked: string | null; done?: Block | undefined }) {
  const entries = useContext(WorkContext);
  const { openAgent } = useChatActions();
  const { sessions, owner } = useLetterScope();
  const found = startedOf(block);
  // A call still out (a delegate that waits) has no answer to name its session yet: its row does.
  const made = found && found.kind !== "sessions" ? startedSession(sessions, owner?.id, block, found) : undefined;
  const madeId = made?.id;
  // Clicked before the row was there (an approval, a worktree being made): it opens once the row comes.
  const [opening, setOpening] = useState(false);
  const pending = block.tool?.status === "pending";
  const letterId = letterIdOf(block);
  useEffect(() => {
    if (!opening || !madeId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the open the click asked for, now that it can
    setOpening(false);
    openAgent(madeId, letterId ? { focus: letterId } : undefined);
  }, [opening, madeId, letterId, openAgent]);
  if (!found) return null;
  const started: Started = made && found.kind !== "sessions" ? { ...found, target: { ...found.target, id: made.id } } : found;
  // Until the row is there, the caller's own CLI: the one Crew picks when the call names none.
  const asked = sessions.find((row) => row.id === owner?.id)?.provider;
  const peerOf = (target: CrewTarget): Peer => {
    const session = target.id ? sessions.find((row) => row.id === target.id) : undefined;
    return { id: target.id, name: session?.name ?? target.name, provider: session?.provider ?? target.provider ?? asked, bot: false };
  };
  const letter = started.kind === "sessions" ? undefined : letterId;
  const focus = letter ? { focus: letter } : undefined;
  const open = (target: CrewTarget) => {
    const entry = target.id ? entries.find((one) => one.id === `session:${target.id}`) : undefined;
    return entry ? () => openAgent(entry.id, focus) : target.id && sessions.some((row) => row.id === target.id) ? () => openAgent(target.id!, focus) : undefined;
  };
  const targets = started.kind === "sessions" ? started.targets : [started.target];
  const prompt = started.kind === "sessions" ? undefined : started.prompt;
  return (
    <div className="flex flex-col gap-0.5">
      {targets.map((target, index) => {
        const peer = peerOf(target);
        return (
          <Beat
            key={target.id ?? `${target.name}-${index}`}
            {...(index === 0 ? { id: block.id } : {})}
            marked={marked}
            letter={letter}
            start={!target.note}
            first={peer}
            verb={target.note ? "could not start" : done ? "finished" : "started"}
            note={target.note}
            failed={Boolean(target.note)}
            onOpen={target.note ? undefined : (open(target) ?? (pending && started.kind !== "sessions" ? () => setOpening(true) : undefined))}
            peek={done ? { title: `What ${peer.name} reported`, text: reportText(done) } : !target.note && prompt ? { title: `What ${peer.name} was asked`, text: prompt } : undefined}
          />
        );
      })}
    </div>
  );
});

/** What a `delegate` that waited got back: the same beat as a report letter, from the call's own answer. */
export const WaitedReport = memo(function WaitedReport({ block }: { block: Block }) {
  const { sessions } = useLetterScope();
  const { openAgent } = useChatActions();
  const started = startedOf(block);
  const target = started && started.kind !== "sessions" ? started.target : undefined;
  const peer = usePeer(target?.id, target?.name ?? "subagent", target?.provider);
  const report = waitedReport(block);
  if (!target || !report) return null;
  const id = target.id;
  return (
    <Beat
      report
      first={peer}
      verb="finished"
      onOpen={id && sessions.some((row) => row.id === id) ? () => openAgent(id) : undefined}
      peek={{ title: `What ${peer.name} reported`, text: report }}
    />
  );
});

/** A Crew subagent's report letter: that it came, where it arrived. Its name's thread opens at that turn. */
export const ReportLetter = memo(function ReportLetter({ block, marked }: { block: Block; marked: string | null }) {
  const from = block.fromBot;
  const { sessions } = useLetterScope();
  const { openAgent } = useChatActions();
  const peer = usePeer(from?.id, from?.name ?? "agent");
  if (!from || !block.letterId) return null;
  const letter = block.letterId;
  return (
    <Beat
      report
      id={block.id}
      marked={marked}
      letter={letter}
      first={peer}
      verb="finished"
      onOpen={from.id && sessions.some((row) => row.id === from.id) ? () => openAgent(from.id, { focus: letter }) : undefined}
      peek={{ title: `What ${peer.name} reported`, text: exitedless(block) }}
    />
  );
});

/** A message out: `Message to [peer]` with how it went over, and the words in a card. */
const SentRow = memo(function SentRow({ block, marked }: { block: Block; marked: string | null }) {
  const sent = sentOf(block);
  const peer = usePeer(sent?.to.id, sent?.to.name ?? "", sent?.to.provider);
  const { inThread, sessions } = useLetterScope();
  const { openAgent } = useChatActions();
  const me = useOwnerPeer();
  if (!sent) return null;
  if (!inThread) {
    const letter = sent.letterId;
    const words = sent.text.trim();
    return (
      <Beat
        id={block.id}
        marked={marked}
        letter={letter}
        verb={sent.handoff ? "Handed you" : "Wrote to"}
        second={peer}
        note={sent.delivery ?? undefined}
        onOpen={peer.id && sessions.some((row) => row.id === peer.id) ? () => openAgent(peer.id!, letter ? { focus: letter } : undefined) : undefined}
        peek={words ? { title: `Message to ${peer.name}`, text: sent.text } : undefined}
      />
    );
  }
  return <Speech id={block.id} marked={marked} letter={sent.letterId} peer={me ?? peer} at={block.at} text={sent.text} />;
});

const CONTROL_ICON = {
  interrupt: HandIcon,
  read: EyeIcon,
  list: UsersIcon,
  stop: CircleStopIcon,
  rename: PencilIcon,
  delete: Trash2Icon,
} as const;

/** `interrupt_session`, `read_session`, `list_peers`, `stop_session`, `update_session`: one line. What a redirect said is in that agent's thread. */
export const ControlRow = memo(function ControlRow({ block, marked }: { block: Block; marked: string | null }) {
  const control = controlOf(block);
  const target = control?.target;
  const peer = usePeer(target?.id, target?.name ?? "", target?.provider);
  if (!control) return null;
  const icon = CONTROL_ICON[control.icon];
  return (
    <StepLine icon={icon} id={block.id} marked={marked} suffix={control.suffix}>
      {/* The agent is named the way a letter's line names it: its mark and name, a word's space each side. */}
      <span className="flex min-w-0 items-center gap-1">
        <span className="shrink-0">{control.before}</span>
        {target ? <Who peer={peer} /> : null}
        {control.after ? <span className="shrink-0">{control.after}</span> : null}
      </span>
    </StepLine>
  );
});

/**
 * A letter from another party (a session, a bot, a parent): its mark in a tile,
 * its name, what kind of letter it is, and the words under it. Not a bubble: the
 * bubble is the user's. A session's question or approval carries its open
 * request under the words.
 */
const LetterIn = memo(function LetterIn({ block, marked }: { block: Block; marked: string | null }) {
  const { inThread } = useLetterScope();
  return inThread ? <LetterInThread block={block} marked={marked} /> : <LetterBeat block={block} marked={marked} />;
});

/**
 * A letter another party wrote to this chat. Its words open in that party's
 * thread when it works for this chat, else in the conversation between the two.
 */
function LetterBeat({ block, marked }: { block: Block; marked: string | null }) {
  const entries = useContext(WorkContext);
  const { sessions, owner, openThread } = useLetterScope();
  const { openAgent } = useChatActions();
  const from = block.fromBot;
  const peer = usePeer(from?.id, from?.name ?? "", undefined);
  if (!from) return null;
  const words = exitedless(block);
  if (block.letterKind === "started") {
    return <Beat id={block.id} marked={marked} letter={block.letterId} first={peer} verb="started this session" peek={{ title: `What ${peer.name} asked`, text: words }} />;
  }
  const asks = block.letterKind === "question" || block.letterKind === "approval";
  const child = from.id ? sessions.find((row) => row.id === from.id && row.kind !== "bot") : undefined;
  const letter = block.letterId;
  const focus = letter ? { focus: letter } : undefined;
  const open = () => {
    if (entries.some((one) => one.id === `session:${from.id}`)) return openAgent(from.id, focus);
    if (owner) openThread({ a: owner, b: resolveParty({ id: from.id, name: from.name }, sessions, owner.id), ...(focus ?? {}) });
  };
  // A subagent's question or approval is answered in its own thread: the clip over the prompt says it waits and opens it there.
  if (asks) return null;
  return (
    <Beat
      id={block.id}
      marked={marked}
      letter={letter}
      first={peer}
      verb="wrote"
      onOpen={child || sessions.some((row) => row.id === from.id) ? open : undefined}
      peek={{ title: `Message from ${peer.name}`, text: words }}
    />
  );
}

/** Inside an agent's thread: a letter's words are what the thread is made of. */
function LetterInThread({ block, marked }: { block: Block; marked: string | null }) {
  const from = block.fromBot;
  const peer = usePeer(from?.id, from?.name ?? "", undefined);
  if (!from) return null;
  const sentAt = (block as ThreadBlock).sentAt;
  const late = sentAt !== undefined && block.at !== undefined && block.at - sentAt > LATE_MS;
  return (
    <Speech
      id={block.id}
      marked={marked}
      letter={block.letterId}
      peer={peer}
      at={late ? sentAt : block.at}
      tag={block.letterKind === "started" ? "Brief" : block.letterKind === "report" ? "Result" : undefined}
      note={late ? `reached it ${clock(block.at!)}` : undefined}
      text={exitedless(block)}
    />
  );
}

/** A letter this long after it was sent says so: the agent worked without it until then. */
const LATE_MS = 60_000;

/**
 * Someone other than the user, in a thread: on the left, with their mark and
 * name. The user is the bubble on the right, in any conversation.
 */
function Speech({ id, marked, letter, peer, at, tag, note, text }: { id: string; marked: string | null; letter?: string | undefined; peer: Peer; at?: number | undefined; tag?: string | undefined; note?: string | undefined; text: string }) {
  return (
    <div data-block={id} data-letter={letter} className={`flex gap-2.5 rounded-xl${id === marked ? " crew-found" : ""}`}>
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center">
        <AgentMark target={peerTarget(peer)} className="size-6" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <div className="flex items-baseline gap-1.5 px-0.5 text-[12px] leading-4">
          <span className="font-medium text-text">{peer.name}</span>
          {at !== undefined ? <span className="text-placeholder tabular-nums">{clock(at)}</span> : null}
          {note ? <span className="text-placeholder">{note}</span> : null}
        </div>
        <div className="max-w-full min-w-0 rounded-2xl rounded-tl-md bg-card px-3.5 py-2.5">
          {tag ? <div className="mb-1 text-[11px] font-medium text-text-muted">{tag}</div> : null}
          <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
            <Markdown text={text} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

/** What an agent said at the end of a turn, in its own thread. */
export function AgentAnswer({ block, report }: { block: Block; report: boolean }) {
  const { speaker } = useLetterScope();
  const me = useOwnerPeer();
  const peer: Peer = speaker ?? me ?? { name: "Agent" };
  return <Speech id={block.id} marked={null} letter={block.letterId} peer={peer} at={block.at} tag={report ? "Report" : undefined} text={block.text} />;
}

/** The user's words on the right; a native subagent's prompt is the words of whoever asked it. */
export function AskedOrSaid({ block }: { block: Block }) {
  const { asker } = useLetterScope();
  if (!asker) return <UserMessage block={block} />;
  return <Speech id={block.id} marked={null} peer={asker} at={block.at} tag="Brief" text={block.text} />;
}

/** The beat a note leaves when the user writes to a child: its name opens that child's thread at the letter. */
const WroteLine = memo(function WroteLine({ block, marked }: { block: Block; marked: string | null }) {
  const { owner, sessions } = useLetterScope();
  const { openAgent } = useChatActions();
  const mark = owner ? checkpointOf(block, owner, botLabel) : null;
  const to = mark && owner ? resolveParty(mark.to, sessions, owner.id) : null;
  const peer = peerOf(sessions, to?.id || undefined, to?.name ?? "");
  if (!mark || mark.from.id !== USER) return block.role === "user" ? <UserMessage block={block} /> : <Note block={block} />;
  const target = peer.id && sessions.some((row) => row.id === peer.id) ? peer.id : undefined;
  return <Beat id={block.id} marked={marked} letter={mark.letterId} first="you" verb="wrote to" second={peer} onOpen={target ? () => openAgent(target, { focus: mark.letterId }) : undefined} />;
});

/** A letter row: the message this chat sent, the letter it received, or the note a write to a child leaves. */
export const LetterRow = memo(function LetterRow({ block, marked }: { block: Block; marked: string | null }) {
  if (block.role === "tool") return <SentRow block={block} marked={marked} />;
  if (block.role === "user" && block.fromBot) return <LetterIn block={block} marked={marked} />;
  return <WroteLine block={block} marked={marked} />;
});

// ── Orchestration rows drawn from events (lib/orchestrationEvents) ──────────
// How it ended takes colour only at the glyph (done green, failed red; stopped
// and the words stay grey; what waits on you is in ink). Nothing folds, one
// agent is one line, and a letter is one line too: what it says opens on a click.

function Clickable({ open, className, title, children }: { open?: (() => void) | undefined; className: string; title?: string | undefined; children: ReactNode }) {
  return open ? (
    <button type="button" data-agent-start onClick={open} title={title} className={`${className} text-left transition-colors hover:bg-hover`}>
      {children}
    </button>
  ) : (
    <div data-agent-start title={title} className={className}>
      {children}
    </div>
  );
}

/** A state as a glyph: a slow dashed ring at work, a green check, a red cross, a grey square; a ring with a dot, in ink, when it waits on you. */
const STATE_LABEL: Record<Standing["kind"], string> = { working: "Working", done: "Done", failed: "Failed", stopped: "Stopped", waiting: "Needs you" };

function StateGlyph({ st }: { st: Standing }) {
  switch (st.kind) {
    case "working":
      return <span className="size-3 animate-[spin_4s_linear_infinite] rounded-full border-[1.5px] border-dashed border-text-muted" />;
    case "done":
      return <CheckIcon className="size-3.5 text-success" strokeWidth={2.25} />;
    case "failed":
      return <FailedCross />;
    case "stopped":
      return <span className="size-2 rounded-[1.5px] bg-text-muted" />;
    case "waiting":
      return <StatusDot status="needs-input" />;
  }
}

const nounOf = (evs: Ev[]) => (evs[0]!.rel === "launch" ? (evs.length === 1 ? "session" : "sessions") : evs.length === 1 ? "agent" : "agents");

/**
 * Split a run of starts: sessions started for the user are their own group, apart from the agents. Each kind
 * is one group however the two interleave, so a session started between two agents does not cut their count.
 */
function runsOf(evs: Ev[]): Ev[][] {
  const runs: Ev[][] = [];
  for (const ev of evs) {
    const same = runs.find((run) => (run[0]!.rel === "launch") === (ev.rel === "launch"));
    if (same) same.push(ev);
    else runs.push([ev]);
  }
  return runs;
}

/**
 * Agents started together. One reads as one line, "Started" and the agent; two or more as a count in ink
 * over a branch per agent. `live`: they are being started now, so each line that comes eases in.
 */
export function StartBlock({ evs, marked = null, live = false }: { evs: Ev[]; marked?: string | null; live?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      {runsOf(evs).map((run) => (
        <StartRun key={`${run[0]!.rowId}-${run[0]!.agent}`} evs={run} marked={marked} live={live} />
      ))}
    </div>
  );
}

/** Opaque, so where the trunk and a curve overlap the line does not darken. */
const TREE_LINE = "color-mix(in oklch, var(--color-text) 18%, var(--color-canvas))";

/** The app's curves (index.css), for the motion drawn from script. */
const curve = (name: "--ease-out" | "--ease-in-out") => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "ease-out";
const stillMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Fades in when it comes while the agents are being started; drawn in place when it was already there. */
function Appear({ when, delay = 0, className = "", children }: { when: boolean; delay?: number; className?: string; children?: ReactNode }) {
  const [fade] = useState(when);
  return (
    <span className={`${className}${fade ? " crew-start-fade" : ""}`} style={fade && delay > 0 ? { animationDelay: `${delay}ms` } : undefined}>
      {children}
    </span>
  );
}

/**
 * One agent of a start. In a group it hangs from the count by a hairline elbow; alone it sits beside "Started".
 * `enter`: it joined while the agents were being started, so it rises in, after the ones started with it.
 * `lines`: its tree lines, drawn as it joins, fade in.
 */
function Branch({ grouped, last, enter, lines, delay, children }: { grouped: boolean; last: boolean; enter: boolean; lines: boolean; delay: number; children: ReactNode }) {
  const [rise] = useState(enter);
  return (
    <div
      className={`relative min-w-0 ${grouped ? "pl-[22px]" : "ml-1.5 flex-1"}${rise ? " crew-start-in" : ""}`}
      style={rise && delay > 0 ? { animationDelay: `${delay}ms` } : undefined}
    >
      {/* The trunk runs on past this branch unless it is the last; the branch leaves it on a curve. */}
      {grouped && !last ? <Appear when={lines} className="absolute top-0 bottom-0 left-[7px] w-px"><TreeTrunk /></Appear> : null}
      {grouped ? <Appear when={lines} className="absolute top-0 left-[7px] h-[15px] w-[12px]"><TreeElbow /></Appear> : null}
      {children}
    </div>
  );
}

const TreeTrunk = () => <span aria-hidden className="absolute inset-0" style={{ background: TREE_LINE }} />;
const TreeElbow = () => <span aria-hidden className="absolute inset-0 rounded-bl-[6px] border-b border-l" style={{ borderColor: TREE_LINE }} />;

/**
 * A change of state, said by the glyph: the new one settles in with a short fade. Not while the line is
 * new, when what the chat already knew lands and nothing happened; with reduced motion, the fade alone.
 */
function useGlyphChange(glyph: RefObject<HTMLSpanElement | null>, kind: Standing["kind"]) {
  const settled = useRef(false);
  const was = useRef(kind);
  useEffect(() => {
    const timer = window.setTimeout(() => (settled.current = true), 1_000);
    return () => window.clearTimeout(timer);
  }, []);
  useLayoutEffect(() => {
    if (was.current === kind) return;
    was.current = kind;
    const el = glyph.current;
    if (!settled.current || !el) return;
    const frames = stillMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: "scale(0.9)", filter: "blur(2px)" },
          { opacity: 1, transform: "none", filter: "none" },
        ];
    el.animate(frames, { duration: 200, easing: curve("--ease-out") });
  }, [glyph, kind]);
}

/** An agent's line: its state as the glyph, its name, then the model that runs it. */
function AgentLine({ ev }: { ev: Ev }) {
  const st = standingOf(ev);
  const glyph = useRef<HTMLSpanElement>(null);
  useGlyphChange(glyph, st.kind);
  // A bot's chat is a conversation, not a console: which model runs an agent is a developer's detail.
  const inBotChat = useChatSession()?.bot === true;
  const { inThread } = useLetterScope();
  const bot = inBotChat && !inThread;
  return (
    <Clickable open={ev.open} title={ev.act === "fail" ? ev.words : undefined} className="-mx-1.5 flex h-7 w-[calc(100%+12px)] min-w-0 items-center overflow-hidden rounded-md px-1.5 text-[13px] leading-[18px]">
      <span ref={glyph} className="grid size-4 shrink-0 place-items-center" title={STATE_LABEL[st.kind]}>
        <StateGlyph st={st} />
      </span>
      <span className="ml-1.5 max-w-[60%] shrink-0 truncate font-medium text-text">{ev.peer.name}</span>
      {/* The model with its provider's mark, both in grey: what runs it, next to what it is called. */}
      {ev.meta && !bot ? (
        <span className="ml-2 flex min-w-[7ch] shrink-[2] items-center gap-1 text-placeholder">
          {ev.peer.provider ? <ProviderIcon provider={ev.peer.provider} className="size-3 shrink-0" /> : null}
          <span className="truncate">{ev.meta}</span>
        </span>
      ) : null}
    </Clickable>
  );
}

/**
 * When a second agent joins the first, the first's line moves from beside "Started" to its branch under the
 * count: it slides there rather than jumping, so the eye stays on it. Reduced motion: it is simply there.
 */
function useSlideIntoGroup(box: RefObject<HTMLDivElement | null>, grouped: boolean) {
  const was = useRef<{ grouped: boolean; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const root = box.current;
    const line = root?.querySelector<HTMLElement>("[data-agent-start]");
    if (!root || !line) return;
    // Its place in the layout, not on screen: a line still rising in would be measured mid-rise.
    const now = { grouped, x: 0, y: 0 };
    for (let el: HTMLElement | null = line; el && el !== root; el = el.offsetParent as HTMLElement | null) {
      now.x += el.offsetLeft;
      now.y += el.offsetTop;
    }
    const before = was.current;
    was.current = now;
    if (!before || before.grouped || !grouped || stillMotion()) return;
    line.animate([{ transform: `translate(${before.x - now.x}px, ${before.y - now.y}px)` }, { transform: "none" }], { duration: 260, easing: curve("--ease-in-out") });
  }, [box, grouped]);
}

const evKey = (ev: Ev) => `${ev.rowId}-${ev.agent}`;

/** One agent: "Started" and its line. Two or more: the count over their branches. */
function StartRun({ evs, marked, live }: { evs: Ev[]; marked: string | null; live: boolean }) {
  // The lines one call made are one block to a search hit: it marks them together.
  const calls: Ev[][] = [];
  for (const ev of evs) {
    const last = calls.at(-1);
    if (last && last[0]!.rowId === ev.rowId) last.push(ev);
    else calls.push([ev]);
  }
  const grouped = evs.length > 1;
  const box = useRef<HTMLDivElement>(null);
  useSlideIntoGroup(box, grouped);
  // Started now, the block rises in as one, whatever it holds; an agent that joins it later rises in on its own.
  const [born] = useState(live);
  const [first] = useState(() => new Set(evs.map(evKey)));
  const joined = live && evs.length > first.size;
  // One element tree for both shapes: the first agent's line stays the same node as a second one joins.
  return (
    <div ref={box} className={`relative ${grouped ? "flex flex-col" : "flex min-w-0 items-center"}${born ? " crew-start-in" : ""}`}>
      <div className="flex h-7 shrink-0 items-center text-[13px] leading-[18px] text-text-muted">
        Started
        {grouped ? (
          // After the first agent's line has slid out from beside "Started", so the two never cross.
          <Appear when={joined} delay={140}>
            <span className="mx-1 font-medium text-text">{evs.length}</span>
            {nounOf(evs)}
          </Appear>
        ) : null}
        {evs[0]!.rel === "launch" ? <span className="ml-1">for you</span> : null}
      </div>
      {calls.map((call) => (
        <div key={call[0]!.rowId} data-block={call[0]!.rowId} className={`${grouped ? "" : "flex min-w-0 flex-1 "}${call[0]!.rowId === marked ? "crew-found" : ""}`.trim() || undefined}>
          {call.map((ev, index) => (
            <Branch key={evKey(ev)} grouped={grouped} last={ev === evs.at(-1)} enter={live && !first.has(evKey(ev))} lines={joined} delay={index * 50}>
              <AgentLine ev={ev} />
            </Branch>
          ))}
        </div>
      ))}
    </div>
  );
}

/** What kind of message a letter is: its icon and which way it reads. */
const LETTER: Record<"brief" | "out" | "ask" | "in", { icon: LucideIcon; lead: string }> = {
  brief: { icon: InfoIcon, lead: "Started by" },
  out: { icon: SendIcon, lead: "Message to" },
  ask: { icon: MessageCircleQuestionIcon, lead: "Question from" },
  in: { icon: MessageSquareIcon, lead: "Message from" },
};

/**
 * A letter is one line, always in the same order, like a step: what kind of
 * message as an icon, which way in words, then who. What it says opens on a
 * click. `failed`: a send Crew refused, with a failed tool's red cross.
 */
export function Letter({ ev, failed = false, marked = null }: { ev: Ev; failed?: boolean; marked?: string | null }) {
  const { icon, lead } = LETTER[ev.act === "brief" ? "brief" : ev.act === "out" ? "out" : ev.act === "ask" ? "ask" : "in"];
  return (
    <StepLine icon={icon} failed={failed} open={ev.open} id={ev.rowId} marked={marked} letter={ev.letter} title={failed ? ev.note : undefined}>
      <span className="shrink-0">{failed ? "Couldn't message" : lead}</span>
      <Who peer={ev.peer} />
    </StepLine>
  );
}

/**
 * A run of letters, as one fixed line: who wrote to whom, the names with their marks as everywhere else, the
 * owner first when it wrote. Nothing opens under it; a name opens its agent. Each letter keeps its place for a
 * search hit, which marks the line.
 */
export function LetterGroup({ evs, marked = null }: { evs: Ev[]; marked?: string | null }) {
  const ctx = useOrchCtx();
  const bot = peerOf(ctx.sessions, ctx.ownerId, ctx.ownerName);
  const line = messagedBy(evs);
  const holds = marked !== null && evs.some((ev) => ev.rowId === marked);
  const word = (text: string) => <span className="shrink-0">{text}</span>;
  const first = line.others[0];
  const sentence =
    line.kind === "each" ? (
      <>
        <Who peer={bot} />
        {word("and")}
        <Who peer={first!} />
        {word("messaged each other")}
      </>
    ) : line.kind === "sent" ? (
      <>
        <Who peer={bot} />
        {word("messaged")}
        <Who peer={first!} />
      </>
    ) : line.kind === "got" ? (
      <>
        <Who peer={first!} />
        {word("messaged")}
        <Who peer={bot} />
      </>
    ) : (
      <>
        {line.way !== "in" && <Who peer={bot} />}
        {line.way !== "in" && word(line.way === "out" ? "messaged" : "exchanged messages with")}
        {line.others.map((peer, index) => (
          <span key={peer.id ?? peer.name} className="flex min-w-0 items-center gap-1">
            {/* The comma sits on the name, as written, not a space away. */}
            <span className="flex min-w-0 items-center">
              <Who peer={peer} />
              {(line.more > 0 ? index < line.others.length - 1 : index < line.others.length - 2) ? <span className="shrink-0">,</span> : null}
            </span>
            {index === line.others.length - 2 && line.more === 0 ? word("and") : null}
          </span>
        ))}
        {line.more > 0 ? word(`and ${line.more} ${line.more === 1 ? "other" : "others"}`) : null}
        {line.way === "in" && word("messaged")}
        {line.way === "in" && <Who peer={bot} />}
      </>
    );
  return (
    <div className={`${STEP_ROW} w-full min-w-0 text-left text-text-muted${holds ? " crew-found" : ""}`} data-block={evs[0]!.rowId}>
      <StepNode>
        <MessagesSquareIcon className="size-3.5" />
      </StepNode>
      <span className="flex min-w-0 items-center gap-1">{sentence}</span>
      {/* The other letters have no row of their own: their places stay, for a search hit to go to. */}
      {evs.slice(1).map((ev) => (
        <span key={ev.rowId} data-block={ev.rowId} className="block h-0 w-0" />
      ))}
    </div>
  );
}

/** An agent named inside a sentence, as every mention draws it. */
function Who({ peer }: { peer: Peer }) {
  return <Mention target={peerTarget(peer)} />;
}

/** An agent known only by the name a note gave: its mark and name, as `Who` draws them. */
export function NamedAgent({ name }: { name: string }) {
  const { sessions } = useLetterScope();
  return <Who peer={peerOf(sessions, undefined, name)} />;
}

/** A session note that says what another agent did to this one (`noteBeatOf`), drawn as the step it is. */
export function NoteBeat({ beat }: { beat: NoteBeatOf }) {
  if (beat.kind === "created")
    return (
      <StepLine icon={InfoIcon}>
        <span className="shrink-0">Started by</span>
        <NamedAgent name={beat.by} />
      </StepLine>
    );
  return (
    // The Stop button's own square: what was pressed, by someone else.
    <StepLine glyph={<SquareIcon className="size-2.5 fill-current" />}>
      <span className="shrink-0">Stopped by</span>
      <NamedAgent name={beat.by} />
    </StepLine>
  );
}

/** A send Crew refused: the letter's own line with a failed tool's red cross. Why is on hover; the words stay out. */
export function RefusedLetter({ block, marked = null }: { block: Block; marked?: string | null }) {
  const ctx = useOrchCtx();
  const detail = block.tool?.detail;
  if (detail?.kind !== "message") return null;
  // `to` is what the model passed: an id or a name. The row names whom it meant, as the old row did.
  const id = detail.toId ?? ctx.sessions.find((r) => r.id === detail.to)?.id;
  const name = detail.toName ?? botLabel(detail.to);
  const ev: Ev = { rowId: block.id, agent: id ?? name, rel: relOf(ctx, id), act: "out", peer: peerOf(ctx.sessions, id, name), note: detail.error, open: opener(ctx, id, name) };
  return <Letter ev={ev} failed marked={marked} />;
}

/** A later line's icon, as the transcript's own control rows wear them; a report is a message. */
const LATER_ICON: Partial<Record<Ev["act"], LucideIcon>> = { finish: MessageSquareIcon, stop: CircleStopIcon, read: EyeIcon, list: UsersIcon, interrupt: HandIcon };
const LATER: Partial<Record<Ev["act"], string>> = { finish: "Reported", fail: "Ended", stop: "Stopped", read: "Read", list: "Listed", interrupt: "Interrupted" };

/** A later line about an agent this chat started: what happened to it, nothing more. */
export function LaterLine({ ev, marked = null }: { ev: Ev; marked?: string | null }) {
  // A look at the workspace names no one: its own sentence is the whole line.
  const lead = ev.act === "other" || ev.act === "list" ? ev.sentence : LATER[ev.act];
  return (
    <StepLine icon={LATER_ICON[ev.act] ?? InfoIcon} failed={ev.act === "fail"} open={ev.open} id={ev.rowId} marked={marked} suffix={ev.suffix}>
      {lead ? <span className="shrink-0">{lead.charAt(0).toUpperCase() + lead.slice(1)}</span> : null}
      {ev.peer.name ? <Who peer={ev.peer} /> : null}
      {ev.note ? <span className="shrink-0">{ev.note}</span> : null}
    </StepLine>
  );
}
