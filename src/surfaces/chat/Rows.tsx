import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRightIcon } from "lucide-react";
import { memo, useMemo, useState, type ReactNode } from "react";
import type { Answers, ApprovalDecision, Block } from "../../lib/blocks";
import { duration, dayName } from "../../lib/time";
import { gapBefore, reportAfter, rowBlocks, sameRow, type Row } from "../../lib/transcriptRows";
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
    sameRow(prev.row, next.row)
  );
}

/** The transcript's rows, in order. A fold holds rows of its own and draws them the same way. */
export function Rows({ rows, working, focusId, onApprove, onAnswer, since, inFold = false }: Props) {
  const signed = lastSignedIn(rows);
  return <>{rows.map((row, index) => {
    // Rows far off screen skip their layout and paint; the last one is the live edge and always draws.
    const live = working && index === rows.length - 1;
    return (
      <RowView
        key={rowKey(row)}
        row={row}
        className={`${gapBefore(rows[index - 1], row)}${inFold || index === rows.length - 1 ? "" : " crew-row"}`.trimStart()}
        live={live}
        focusId={focusId}
        onApprove={onApprove}
        onAnswer={onAnswer}
        since={live ? since : undefined}
        inFold={inFold}
        done={reportAfter(row, rows[index + 1])}
        absorbed={reportAfter(rows[index - 1], row) !== undefined}
        signedIn={index < signed}
      />
    );
  })}</>;
}

/** What names a row between renders: its own id, or its block's. */
function rowKey(row: Row): string {
  switch (row.kind) {
    case "activity":
    case "fold":
    case "footer":
    case "date":
    case "queued":
      return row.id;
    default:
      return row.block.id;
  }
}

const RowView = memo(function RowView({ row, className, live, focusId, onApprove, onAnswer, since, inFold, done, absorbed, signedIn }: RowProps) {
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
            flat={inFold}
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
          <SettledCard block={row.block} marked={focusId} />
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
            <AssistantMessage block={block} />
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
