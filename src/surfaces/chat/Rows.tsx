import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRightIcon } from "lucide-react";
import { memo, use, useMemo, useState, type ReactNode } from "react";
import type { Answers, ApprovalDecision, Block } from "../../lib/blocks";
import { duration, dayName } from "../../lib/time";
import { gapBefore, isStepRow, reportAfter, rowBlocks, sameRow, STEP_GAP, type Row } from "../../lib/transcriptRows";
import { ActivityGroup, Captures, Under } from "./Activity";
import { SentFiles } from "./SentFiles";
import { capturesOf } from "../../lib/attachments";
import { BackgroundMarker } from "./Background";
import { QueuedGroup, RefusedRow } from "./Letters";
import { AgentAnswer, AskedOrSaid, ControlRow, LetterRow, ReportLetter, StartedRow, SubagentCall, SubagentReport, WaitedReport } from "./Orchestration";
import { AssistantMessage, DateBreak, SharedFiles, SystemLine, TurnFooter } from "./Message";
import { isSignedInNote } from "../../lib/auth";
import { agentDetail } from "../../lib/subagent";
import { waitedReport } from "../../lib/orchestration";
import { SettledCard } from "./SettledCard";
import { ConfirmCard } from "./ConfirmCard";
import { StartBlock, LaterLine, Letter, LetterGroup, RefusedLetter } from "./Orchestration";
import { letterRuns, type Slot } from "../../lib/letterGroups";
import { eventsOf, hiddenEv, isLetterEv, settledBy, type Ev } from "../../lib/orchestrationEvents";
import { couldBecomeNoReply, isNoReply } from "../../lib/noReply";
import { ChoiceContext, useChatSession, useLetterScope, useOrchCtx } from "./context";
import { AnsweredChoice, ChoiceList } from "./QuestionCard";
import { useDropQueued } from "./Queue";
import { isWaiting } from "../../lib/letters";

type Props = {
  rows: Row[];
  /** The agent is mid-turn: the last row is the work it is doing. */
  working: boolean;
  focusId: string | null;
  onApprove: (requestId: number, decision: ApprovalDecision) => void;
  onAnswer: (requestId: number, answers: Answers | null) => void;
  /** When the running turn began, for the clock on its live line. */
  since?: number | undefined;
  /** Drawn inside a turn's fold: runs list their steps instead of folding them again. */
  inFold?: boolean | undefined;
};

/** The index of the last sign-in note: a sign-in prompt above it is answered. -1 when there is none. */
function lastSignedIn(rows: Row[]): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "message" && row.block.role === "system" && isSignedInNote(row.block.text)) return index;
  }
  return -1;
}

type RowProps = {
  row: Row;
  className: string;
  /** The row is the live end of a running turn. */
  live: boolean;
  focusId: string | null;
  onApprove: Props["onApprove"];
  onAnswer: Props["onAnswer"];
  since?: number | undefined;
  inFold: boolean;
  /** The report that follows a subagent or start row and is drawn in its beat. */
  done?: Block | undefined;
  /** A report drawn in the beat of the row before it: nothing of its own. */
  absorbed: boolean;
  /** A sign-in prompt that a later note answers. */
  signedIn: boolean;
  /** In a bot's chat: its replies are bubbles. */
  bot: boolean;
};

/**
 * The transcript regroups its rows on every frame a turn streams, so `row` is a
 * fresh object holding the same blocks. Comparing it by content is what lets a
 * thread of a thousand rows commit only the one that is changing.
 */
function sameRowProps(prev: RowProps, next: RowProps): boolean {
  return (
    prev.className === next.className &&
    prev.live === next.live &&
    prev.focusId === next.focusId &&
    prev.onApprove === next.onApprove &&
    prev.onAnswer === next.onAnswer &&
    prev.since === next.since &&
    prev.inFold === next.inFold &&
    prev.done === next.done &&
    prev.absorbed === next.absorbed &&
    prev.signedIn === next.signedIn &&
    prev.bot === next.bot &&
    sameRow(prev.row, next.row)
  );
}

/** The transcript's rows, in order. A fold holds rows of its own and draws them the same way. */
export function Rows({ rows: all, working, focusId, onApprove, onAnswer, since, inFold = false }: Props) {
  const { inThread } = useLetterScope();
  // A bot's replies are bubbles; a thread's and an agent's own chat keep their column.
  const chat = useChatSession();
  const bot = chat?.bot === true && !inThread;
  // A bot or a session of the user's with nothing to say answers `NO_REPLY`: nothing is drawn, not even for the
  // moment between the text arriving and the daemon marking the block hidden, nor while it is still being written.
  const hush = bot || (chat?.quiet === true && !inThread);
  const rows = useMemo(() => (hush ? all.filter((row) => !isQuietReply(row)) : all), [all, hush]);
  const ctx = useOrchCtx();
  const proto = !inThread && !inFold;
  const settled = proto ? settledBy(rows) : new Map();
  const evsAt = proto
    ? rows.map((row, index) => eventsOf(row, rows[index + 1], ctx)?.map((ev) => (ev.starts && settled.has(ev.agent) ? { ...ev, state: settled.get(ev.agent) } : ev)) ?? null)
    : [];
  const signed = lastSignedIn(rows);
  /** A row that starts agents: its own subagents, or sessions it launched for the user. */
  const childStart = (index: number) => {
    const evs = evsAt[index];
    const row = rows[index];
    return Boolean(row && evs && evs.length > 0 && (row.kind === "started" || row.kind === "subagent") && evs.every((e) => e.starts));
  };
  /** A row that reads as one step: a run of calls, something sent to the background, a letter or a later line about an agent. */
  const stepLike = (index: number) => {
    const row = rows[index];
    if (!row) return false;
    if (isStepRow(row) && row.kind !== "control") return true;
    return Boolean(evsAt[index] && !childStart(index) && evsAt[index]!.every((ev) => !ev.starts));
  };
  // A run of two letters or more is one line (`LetterGroup`), in a bot's chat and a session's alike: talking to
  // other agents is the agent's own work, and one line says it. A letter alone stays its row, which opens it.
  const runOf = new Map<number, number[]>();
  if (proto) {
    const slots = rows.map((row, index): Slot => {
      const evs = evsAt[index];
      if (row.kind === "report" && reportAfter(rows[index - 1], row)) return "blank";
      if (!evs) return "other";
      const shown = evs.filter((ev) => !hiddenEv(ev));
      if (shown.length === 0) return "blank";
      // A letter still waiting on someone is a card to act on: it stays where it is.
      const asking = shown.some((ev) => ev.act === "ask" && (ev.state === "question" || ev.state === "approval"));
      // So does one that had to wait for its machine: its line says whether it got there.
      return row.kind === "letter" && shown.every((ev) => isLetterEv(ev) && !ev.waiting) && !asking ? "letter" : "other";
    });
    for (const run of letterRuns(slots)) for (const index of run) runOf.set(index, run);
  }
  /** One row, memoized: while a turn streams, only the row that changed draws again. */
  const view = (row: Row, index: number, gap: string) => {
    const live = working && index === rows.length - 1;
    // In the main transcript, rows far off screen skip their layout and paint; the last one is the
    // live edge and always draws. An agent's panel and a fold draw every row: they land on a row by
    // its place, and a skipped row has neither its height nor its text yet.
    const className = `${gap}${proto && index !== rows.length - 1 ? " crew-row" : ""}`.trimStart();
    return (
      <RowView
        key={rowKey(row)}
        row={row}
        className={className}
        live={live}
        focusId={focusId}
        onApprove={onApprove}
        onAnswer={onAnswer}
        since={live ? since : undefined}
        inFold={inFold}
        done={reportAfter(row, rows[index + 1])}
        absorbed={reportAfter(rows[index - 1], row) !== undefined}
        signedIn={index < signed}
        bot={bot}
      />
    );
  };
  if (proto) {
    return <>{rows.map((row, index) => {
      const prev = rows[index - 1];
      // Steps in a row sit apart by the one rule, whatever kind each is.
      const gap = stepLike(index) && stepLike(index - 1) ? STEP_GAP : gapBefore(prev, row);
      const evs = evsAt[index];
      // A row that draws nothing of its own (a report its start line already says) still has its place, for a search hit to go to.
      const hidden = (block: Block) => <span key={rowKey(row)} data-block={block.id} className="block h-0" />;
      if (row.kind === "report" && reportAfter(prev, row)) return hidden(row.block);
      const run = runOf.get(index);
      if (run) {
        if (index !== run[0]) return null;
        const letters = run.flatMap((at) => evsAt[at]!.filter((ev) => !hiddenEv(ev)));
        return <div key={rowKey(row)} className={gap}><LetterGroup evs={letters} marked={focusId} /></div>;
      }
      // A refused send: the letter's line in red, not the prompt and the error.
      if (row.kind === "refused") return <div key={rowKey(row)} className={gap}><RefusedLetter block={row.block} marked={focusId} /></div>;
      if (!evs) return <div key={rowKey(row)}>{view(row, index, gap)}</div>;
      let content: ReactNode;
      if (childStart(index)) {
        if (index > 0 && childStart(index - 1)) return null;
        const run: Ev[] = [];
        let at = index;
        for (; at < rows.length && childStart(at); at++) run.push(...evsAt[at]!);
        // At the live edge of a working chat, the agents are being started now: each line eases in as it comes.
        content = <StartBlock evs={run} marked={focusId} live={working && at === rows.length} />;
      } else {
        const shown = evs.filter((ev) => !hiddenEv(ev));
        if (shown.length === 0) return "block" in row ? hidden(row.block) : null;
        content = (
          <div className="flex flex-col gap-2">
            {shown.map((ev: Ev) => (isLetterEv(ev) ? <Letter key={ev.agent} ev={ev} marked={focusId} /> : ev.starts ? <StartBlock key={ev.agent} evs={[ev]} marked={focusId} /> : <LaterLine key={ev.agent} ev={ev} marked={focusId} />))}
          </div>
        );
      }
      return <div key={rowKey(row)} className={gap}>{content}</div>;
    })}</>;
  }
  return <>{rows.map((row, index) => view(row, index, gapBefore(rows[index - 1], row)))}</>;
}

function isQuietReply(row: Row): boolean {
  if (row.kind !== "message" || row.block.role !== "assistant") return false;
  return isNoReply(row.block.text) || (row.block.streaming === true && couldBecomeNoReply(row.block.text));
}

const rowKey = (row: Row): string => ("block" in row ? row.block.id : row.id);

/** A bot's offer, under its message: its choices while it is open, the one picked once it is answered. */
function Choices({ block }: { block: Block }) {
  const scope = use(ChoiceContext);
  const picked = scope?.picks.get(block.id);
  if (!scope || !block.choices) return null;
  if (picked) return <PickedChoice options={block.choices} index={picked.index} answer={picked.answer} />;
  if (!scope.pick || !scope.open.has(block.id)) return null;
  return <ChoiceList options={block.choices} onPick={scope.pick} hot={scope.hot === block.id} />;
}

function PickedChoice({ options, index, answer }: { options: NonNullable<Block["choices"]>; index: number; answer: Block }) {
  const undo = useDropQueued(answer);
  return <AnsweredChoice options={options} index={index} answerId={answer.id} queued={isWaiting(answer)} onUndo={undo} />;
}

const RowView = memo(function RowView({ row, className, live, focusId, onApprove, onAnswer, since, inFold, done, absorbed, signedIn, bot }: RowProps) {
  switch (row.kind) {
    case "activity":
      return (
        <div className={className} {...(row.blocks.length === 1 && row.blocks[0]!.letterId ? { "data-letter": row.blocks[0]!.letterId } : {})}>
          <ActivityGroup
            blocks={row.blocks}
            live={live}
            focusId={focusId}
            marked={focusId}
            onApprove={onApprove}
            onAnswer={onAnswer}
            since={since}
            flat={inFold || bot}
          />
        </div>
      );
    case "fold":
      return (
        <div className={className}>
          <TurnFold row={row} focusId={focusId}>
            <Rows rows={row.rows} working={false} focusId={focusId} onApprove={onApprove} onAnswer={onAnswer} inFold />
          </TurnFold>
        </div>
      );
    case "footer":
      return (
        <div data-turn-footer className={className}>
          <TurnFooter
            {...(row.at !== undefined ? { at: row.at } : {})}
            {...(row.text !== undefined ? { text: row.text } : {})}
          />
        </div>
      );
    case "date":
      return (
        <div className={className}>
          <DateBreak label={dayName(row.at)} />
        </div>
      );
    case "letter":
      return (
        <div className={className}>
          <LetterRow block={row.block} marked={focusId} />
        </div>
      );
    case "control":
      return (
        <div className={className}>
          <ControlRow block={row.block} marked={focusId} />
        </div>
      );
    case "refused":
      return (
        <div data-block={row.block.id} className={className}>
          <RefusedRow block={row.block} />
        </div>
      );
    case "background":
      return (
        <div data-block={row.block.id} className={className}>
          <BackgroundMarker block={row.block} />
        </div>
      );
    case "subagent":
      return (
        <div className={className}>
          <SubagentCall block={row.block} marked={focusId} done={done} />
        </div>
      );
    case "started":
      return (
        <div className={className}>
          <StartedRow block={row.block} marked={focusId} done={done} />
        </div>
      );
    case "report":
      // Right after its agent's start, it is drawn in that start's beat.
      if (absorbed) return null;
      return (
        <div className={className}>
          {agentDetail(row.block) ? (
            <SubagentReport block={row.block} />
          ) : waitedReport(row.block) ? (
            <WaitedReport block={row.block} />
          ) : (
            <ReportLetter block={row.block} marked={focusId} />
          )}
        </div>
      );
    case "shared":
      return (
        <div data-block={row.block.id} className={className}>
          <SharedFiles block={row.block} />
        </div>
      );
    case "decision":
      return (
        <div className={className}>
          {row.block.confirm ? <ConfirmCard block={row.block} marked={focusId} /> : <SettledCard block={row.block} marked={focusId} />}
        </div>
      );
    case "queued":
      return (
        <div className={className}>
          <QueuedGroup blocks={row.blocks} />
        </div>
      );
    case "message": {
      const { block } = row;
      return (
        <div
          data-block={block.id}
          data-message={block.role}
          className={`${className}${block.id === focusId ? " crew-found" : ""}`}
        >
          {row.answer ? (
            <AgentAnswer block={block} report={row.answer === "report"} />
          ) : block.role === "user" ? (
            <AskedOrSaid block={block} />
          ) : block.role === "system" ? (
            <SystemLine block={block} signedIn={signedIn} />
          ) : (
            <>
              {block.text.trim() ? <AssistantMessage block={block} bot={bot} /> : null}
              {block.files && block.files.length > 0 ? (
                <div className={block.text.trim() ? "mt-2" : ""}>
                  <SentFiles files={block.files} />
                </div>
              ) : null}
              {bot && block.choices ? <Choices block={block} /> : null}
            </>
          )}
        </div>
      );
    }
  }
}, sameRowProps);

/**
 * A finished turn's work, behind the line that says how long it took. Opens
 * for a search hit inside it; otherwise it stays as the reader left it. What
 * the work captured stays in sight under the line, as under a run's.
 */
export function TurnFold({
  row,
  focusId,
  children,
}: {
  row: Extract<Row, { kind: "fold" }>;
  focusId: string | null;
  children: ReactNode;
}) {
  const [pinned, setPinned] = useState<boolean | null>(null);
  const holds = focusId !== null && row.rows.some((inner) => rowBlocks(inner).some((block) => block.id === focusId));
  // Sent to a row inside, it opens even if the reader had closed it.
  const [sentTo, setSentTo] = useState(focusId);
  if (focusId !== sentTo) {
    setSentTo(focusId);
    if (holds) setPinned(null);
  }
  const open = pinned ?? holds;
  const captures = useMemo(() => capturesOf(row.rows.flatMap(rowBlocks)), [row.rows]);
  const label = row.durationMs !== undefined ? `Worked for ${duration(row.durationMs)}` : "Worked";
  return (
    <Collapsible.Root open={open} onOpenChange={(next) => setPinned(next)}>
      <Collapsible.Trigger className="group flex min-h-[26px] w-full items-center gap-1.5 py-0.5 text-left text-[13px] leading-[18px]">
        <span className="text-text-muted tabular-nums transition-colors group-hover:text-text">{label}</span>
        <ChevronRightIcon className={`size-3 text-icon opacity-0 transition-[opacity,transform] duration-150 group-hover:opacity-100 ${open ? "rotate-90 opacity-100" : ""}`} />
        <span className="h-px flex-1 bg-hairline" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="crew-phase-panel">
        <div className="pt-2.5">{children}</div>
      </Collapsible.Panel>
      <Under folded={open}>
        <Captures files={captures} flush />
      </Under>
    </Collapsible.Root>
  );
}
