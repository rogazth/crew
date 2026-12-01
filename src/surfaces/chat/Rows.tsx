import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRightIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { Answers, ApprovalDecision, Block } from "../../lib/blocks";
import { duration, dayName } from "../../lib/time";
import { gapBefore, isStepRow, reportAfter, rowBlocks, STEP_GAP, type Row } from "../../lib/transcriptRows";
import { ActivityGroup, Captures, Under } from "./Activity";
import { capturesOf } from "../../lib/attachments";
import { BackgroundMarker } from "./Background";
import { QueuedGroup, RefusedRow } from "./Letters";
import { AgentAnswer, AskedOrSaid, ControlRow, LetterRow, ReportLetter, StartedRow, SubagentCall, SubagentReport, WaitedReport } from "./Orchestration";
import { AssistantMessage, DateBreak, SharedFiles, SystemLine, TurnFooter } from "./Message";
import { isSignedInNote } from "../../lib/auth";
import { agentDetail } from "../../lib/subagent";
import { waitedReport } from "../../lib/orchestration";
import { SettledCard } from "./SettledCard";
import { StartBlock, LaterLine, Letter, RefusedLetter } from "./Orchestration";
import { eventsOf, hiddenEv, isLetterEv, settledBy, type Ev } from "../../lib/orchestrationEvents";
import { useChatSession, useLetterScope, useOrchCtx } from "./context";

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

/** A login's note stands later in the rows: the sign-in prompt at `index` is answered. */
function signedAfter(rows: Row[], index: number): boolean {
  return rows.slice(index + 1).some((row) => row.kind === "message" && row.block.role === "system" && isSignedInNote(row.block.text));
}

/** The transcript's rows, in order. A fold holds rows of its own and draws them the same way. */
export function Rows({ rows, working, focusId, onApprove, onAnswer, since, inFold = false }: Props) {
  const { inThread } = useLetterScope();
  // A bot's replies are bubbles; a thread's and an agent's own chat keep their column.
  const bot = useChatSession()?.bot === true && !inThread;
  const ctx = useOrchCtx();
  const proto = !inThread && !inFold;
  const settled = proto ? settledBy(rows) : new Map();
  const evsAt = proto
    ? rows.map((row, index) => eventsOf(row, rows[index + 1], ctx)?.map((ev) => (ev.starts && settled.has(ev.agent) ? { ...ev, state: settled.get(ev.agent) } : ev)) ?? null)
    : [];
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
  if (proto) {
    return <>{rows.map((row, index) => {
      const prev = rows[index - 1];
      // Steps in a row sit apart by the one rule, whatever kind each is.
      const gap = stepLike(index) && stepLike(index - 1) ? STEP_GAP : gapBefore(prev, row);
      const evs = evsAt[index];
      // A row that draws nothing of its own (a report its start line already says) still has its place, for a search hit to go to.
      const hidden = (block: Block) => <span key={rowKey(row)} data-block={block.id} className="block h-0" />;
      if (row.kind === "report" && reportAfter(prev, row)) return hidden(row.block);
      // A refused send: the letter's line in red, not the prompt and the error.
      if (row.kind === "refused") return <div key={rowKey(row)} className={gap}><RefusedLetter block={row.block} marked={focusId} /></div>;
      if (!evs) return <div key={rowKey(row)}>{renderRow(row, index, gap)}</div>;
      let content: ReactNode;
      if (childStart(index)) {
        if (index > 0 && childStart(index - 1)) return null;
        const run: Ev[] = [];
        for (let at = index; at < rows.length && childStart(at); at++) run.push(...evsAt[at]!);
        content = <StartBlock evs={run} marked={focusId} />;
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
  return <>{rows.map((row, index) => renderRow(row, index, gapBefore(rows[index - 1], row)))}</>;

  function renderRow(row: Row, index: number, className: string): ReactNode {
    switch (row.kind) {
      case "activity":
        return (
          <div key={row.id} className={className} {...(row.blocks.length === 1 && row.blocks[0]!.letterId ? { "data-letter": row.blocks[0]!.letterId } : {})}>
            <ActivityGroup
              blocks={row.blocks}
              live={working && index === rows.length - 1}
              focusId={focusId}
              marked={focusId}
              onApprove={onApprove}
              onAnswer={onAnswer}
              since={working && index === rows.length - 1 ? since : undefined}
              flat={inFold}
            />
          </div>
        );
      case "fold":
        return (
          <div key={row.id} className={className}>
            <TurnFold row={row} focusId={focusId}>
              <Rows rows={row.rows} working={false} focusId={focusId} onApprove={onApprove} onAnswer={onAnswer} inFold />
            </TurnFold>
          </div>
        );
      case "footer":
        return (
          <div key={row.id} data-turn-footer className={className}>
            <TurnFooter
              {...(row.at !== undefined ? { at: row.at } : {})}
              {...(row.text !== undefined ? { text: row.text } : {})}
            />
          </div>
        );
      case "date":
        return (
          <div key={row.id} className={className}>
            <DateBreak label={dayName(row.at)} />
          </div>
        );
      case "letter":
        return (
          <div key={row.block.id} className={className}>
            <LetterRow block={row.block} marked={focusId} />
          </div>
        );
      case "control":
        return (
          <div key={row.block.id} className={className}>
            <ControlRow block={row.block} marked={focusId} />
          </div>
        );
      case "refused":
        return (
          <div key={row.block.id} data-block={row.block.id} className={className}>
            <RefusedRow block={row.block} />
          </div>
        );
      case "background":
        return (
          <div key={row.block.id} data-block={row.block.id} className={className}>
            <BackgroundMarker block={row.block} />
          </div>
        );
      case "subagent":
        return (
          <div key={row.block.id} className={className}>
            <SubagentCall block={row.block} marked={focusId} done={reportAfter(row, rows[index + 1])} />
          </div>
        );
      case "started":
        return (
          <div key={row.block.id} className={className}>
            <StartedRow block={row.block} marked={focusId} done={reportAfter(row, rows[index + 1])} />
          </div>
        );
      case "report":
        // Right after its agent's start, it is drawn in that start's beat.
        if (reportAfter(rows[index - 1], row)) return null;
        return (
          <div key={row.block.id} className={className}>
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
          <div key={row.block.id} data-block={row.block.id} className={className}>
            <SharedFiles block={row.block} />
          </div>
        );
      case "decision":
        return (
          <div key={row.block.id} className={className}>
            <SettledCard block={row.block} marked={focusId} />
          </div>
        );
      case "queued":
        return (
          <div key={row.id} className={className}>
            <QueuedGroup blocks={row.blocks} />
          </div>
        );
      case "message": {
        const { block } = row;
        return (
          <div
            key={block.id}
            data-block={block.id}
            data-message={block.role}
            {...(bot && !row.answer && block.role === "assistant" && (inFold || rows[index + 1]?.kind === "activity") ? { "data-narration": "" } : {})}
            className={`${className}${block.id === focusId ? " crew-found" : ""}`}
          >
            {row.answer ? (
              <AgentAnswer block={block} report={row.answer === "report"} />
            ) : block.role === "user" ? (
              <AskedOrSaid block={block} />
            ) : block.role === "system" ? (
              <SystemLine block={block} signedIn={signedAfter(rows, index)} />
            ) : (
              <AssistantMessage block={block} bot={bot} />
            )}
          </div>
        );
      }
    }
  }
}

const rowKey = (row: Row): string => ("block" in row ? row.block.id : row.id);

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
