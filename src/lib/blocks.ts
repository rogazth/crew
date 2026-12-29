import type {
  BotRef,
  ApprovalDecision,
  AttachedFile,
  Block,
  BlockApproval,
  BlockConfirm,
  BlockRole,
  ConfirmState,
  HarnessEvent,
  Question,
  SubagentState,
  ToolDetail,
  ToolStatus,
  TurnUsage,
} from "./protocol";
import { isNoReply } from "./noReply";

export type {
  BotRef,
  ApprovalDecision,
  AttachedFile,
  Block,
  BlockConfirm,
  BlockRole,
  ConfirmState,
  HarnessEvent,
  Question,
  SubagentState,
  ToolStatus,
  TurnUsage,
};

export type Answers = { [key in string]: string };

export function newBlock(role: BlockRole, text = ""): Block {
  return { id: crypto.randomUUID(), role, text, at: Date.now() };
}

/** A run reads as failed only when all of it did: one tool failing on the way shows on that tool's row. */
export function allFailed(blocks: readonly Block[]): boolean {
  const tools = blocks.filter((block) => block.tool);
  return tools.length > 0 && tools.every((block) => block.tool?.status === "failed");
}

export function isOpen(block: Block): boolean {
  if (block.role === "tool") return block.tool?.status === "pending";
  if (block.role === "approval") return block.approval != null && !block.approval.decided;
  if (block.role === "question") {
    return block.question != null && !block.question.answers && !block.question.dismissed;
  }
  return false;
}

/**
 * A card the user has to answer. A running tool is open too, but it waits on
 * the agent, not on them.
 */
export function awaitsUser(block: Block): boolean {
  return (block.role === "approval" || block.role === "question") && isOpen(block);
}

/** The subagent a chat asks a permission for. An agent chose its name. */
export type Mate = { id: string; name: string };

/** Whoever started it may not decide it, so the chat the person is in asks them. An older crewd does not write it there. */
export const mateOf = (block: Block): Mate | undefined => (block.approval as (BlockApproval & { subagent?: Mate }) | undefined)?.subagent;

export function settleStreaming(blocks: Block[]): Block[] {
  return blocks.map((block) => (block.streaming ? { ...block, streaming: false } : block));
}

/**
 * Nothing may stay open once the turn is over: a pending tool has either run
 * (`completed`) or its process died (`interrupted`); an unanswered approval
 * was never granted; an unanswered question was dismissed. One that is for a
 * subagent goes on waiting: that one did not end.
 */
export function settleTurn(blocks: Block[], tools: "completed" | "interrupted"): Block[] {
  return settleStreaming(blocks).map((block) => {
    // A turn that ends leaves a background subagent running; a process that
    // dies takes it along.
    if (tools === "interrupted" && block.tool) {
      const detail = block.tool.detail;
      if (detail?.kind === "agent" && (detail.state === undefined || detail.state === "running")) {
        const stopped: ToolDetail = {
          ...detail,
          ...(detail.state ? { state: "stopped" as const } : {}),
          ...(detail.steps ? { steps: settleTurn(detail.steps, "interrupted") } : {}),
        };
        const status = block.tool.status === "pending" ? tools : block.tool.status;
        block = { ...block, tool: { ...block.tool, status, detail: stopped } };
      }
    }
    if (block.tool?.status === "pending") return { ...block, tool: { ...block.tool, status: tools } };
    if (block.approval && !block.approval.decided && !mateOf(block)) {
      return { ...block, approval: { ...block.approval, decided: "deny" } };
    }
    if (block.question && !block.question.answers && !block.question.dismissed) {
      return { ...block, question: { ...block.question, dismissed: true } };
    }
    return block;
  });
}

function lastIndex(blocks: Block[], match: (block: Block) => boolean): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (match(blocks[index]!)) return index;
  }
  return -1;
}

function replaceAt(blocks: Block[], at: number, block: Block): Block[] {
  const next = blocks.slice();
  next[at] = block;
  return next;
}

/**
 * The call that `event` ended, its own or a subagent's step, with how long it took: as the daemon counts it (`time_tool` in transcript.rs),
 * so it says the same when it is read again. Not in `applyEvent`, which folds what happened long ago too.
 */
export function timeCall(blocks: Block[], event: HarnessEvent, now = Date.now()): Block[] {
  if (event.type === "subagent.event") {
    const at = lastIndex(blocks, (block) => block.tool?.callId === event.callId);
    const { tool } = blocks[at] ?? {};
    const step = stepEvent(event.event);
    if (tool?.detail?.kind !== "agent" || !tool.detail.steps || !step) return blocks;
    const steps = timeCall(tool.detail.steps, step, now);
    return steps === tool.detail.steps ? blocks : replaceAt(blocks, at, { ...blocks[at]!, tool: { ...tool, detail: { ...tool.detail, steps } } });
  }
  if (event.type !== "tool.updated" || !event.status || event.status === "pending") return blocks;
  const at = lastIndex(blocks, (block) => block.tool?.callId === event.callId);
  const block = blocks[at];
  if (!block?.tool || block.at === undefined || block.tool.durationMs !== undefined) return blocks;
  return replaceAt(blocks, at, { ...block, tool: { ...block.tool, durationMs: Math.max(0, now - block.at) } });
}

export function applyEvent(blocks: Block[], event: HarnessEvent): Block[] {
  switch (event.type) {
    case "message.delta":
      return appendStreaming(blocks, "assistant", event.text);
    case "reasoning.delta":
      return appendStreaming(blocks, "reasoning", event.text);
    case "message.completed":
      return settleStreaming(blocks);
    case "message.sent":
      // Whole at once, after whatever the model had half-said before the call.
      return [
        ...settleStreaming(blocks),
        {
          ...newBlock("assistant", event.text),
          sent: true,
          ...(event.choices ? { choices: event.choices } : {}),
          ...(event.files?.length ? { files: event.files } : {}),
        },
      ];
    case "turn.completed": {
      const settled = settleTurn(blocks, "completed");
      const usage = event.usage;
      if (!usage) return settled;
      // The last block of the turn, the same one the daemon writes it to. It
      // is also the one place the reader is certainly looking: a window holds
      // the newest blocks, and a reply from before the window is not in it.
      const index = settled.length - 1;
      if (index < 0) return settled;
      return settled.map((block, i) => (i === index ? { ...block, usage, at: Date.now() } : block));
    }
    case "tool.started": {
      const settled = settleStreaming(blocks);
      const tool: Block = {
        ...newBlock("tool", event.title),
        tool: {
          callId: event.callId,
          name: event.name,
          title: event.title,
          status: "pending",
          ...(event.detail ? { detail: event.detail } : {}),
        },
      };
      const last = settled.at(-1);
      if (last?.approval && !mateOf(last) && last.approval.decided !== "deny" && last.text === event.title) {
        return [...settled.slice(0, -1), { ...tool, id: last.id, approval: last.approval }];
      }
      return [...settled, tool];
    }
    case "tool.updated":
      return blocks.map((block) => {
        if (block.tool?.callId !== event.callId) return block;
        const title = event.title ?? block.tool.title;
        return {
          ...block,
          text: title,
          tool: {
            ...block.tool,
            title,
            status: event.status ?? block.tool.status,
            // An update with no detail is a status change, not an erasure: the
            // command a row already showed stays on it.
            ...(event.detail ? { detail: merged(block.tool.detail, event.detail) } : {}),
          },
        };
      });
    case "tool.files":
      return blocks.map((block) => {
        if (block.tool?.callId !== event.callId) return block;
        // Each path once: a history read again names the same image the same way.
        const kept = block.files ?? [];
        const added = event.files.filter((file) => !kept.some((old) => old.path === file.path));
        return added.length > 0 ? { ...block, files: [...kept, ...added] } : block;
      });
    case "subagent.event": {
      const step = stepEvent(event.event);
      if (!step) return blocks;
      return withSubagent(blocks, event.callId, (detail) => ({
        ...detail,
        state: detail.state ?? "running",
        steps: applyEvent(detail.steps ?? [], step),
      }));
    }
    case "subagent.updated":
      return withSubagent(blocks, event.callId, (detail) => {
        const next: AgentDetail = { ...detail };
        if (event.background !== undefined) next.background = event.background;
        if (event.output?.trim()) next.output = event.output;
        if (event.activity !== undefined) next.activity = event.activity;
        if (event.state) {
          next.state = event.state;
          if (event.state !== "running") {
            delete next.activity;
            if (next.steps) next.steps = settleTurn(next.steps, event.state === "done" ? "completed" : "interrupted");
          }
        }
        return next;
      });
    case "approval.requested":
      return [
        ...settleStreaming(blocks),
        {
          ...newBlock("approval", event.title),
          approval: {
            requestId: event.requestId,
            name: event.name,
            ...(event.input ? { input: event.input } : {}),
            ...(event.always === undefined ? {} : { always: event.always }),
            ...(event.remember && { remember: event.remember }),
            ...("subagent" in event && { subagent: event.subagent }),
          },
        },
      ];
    case "approval.resolved": {
      // Request ids restart with every turn, so the id alone names an approval
      // in every turn that ever ran. Only the newest one still waiting can be
      // the one being answered.
      const at = lastIndex(
        blocks,
        (block) => block.approval?.requestId === event.requestId && block.approval.decided === undefined,
      );
      if (at < 0) return blocks;
      const block = blocks[at]!;
      const decided = event.decision === "cancelled" ? "deny" : event.decision;
      return replaceAt(blocks, at, {
        ...block,
        approval: { ...block.approval!, decided },
      });
    }
    case "question.requested": {
      const settled = settleStreaming(blocks);
      const first = event.questions[0];
      const card: Block = {
        ...newBlock("question", first?.header || first?.question || "Question"),
        question: { requestId: event.requestId, questions: event.questions },
      };
      const last = settled.at(-1);
      if (last?.tool?.status === "pending" && isQuestionTool(last.tool.name)) {
        return [...settled.slice(0, -1), { ...card, id: last.id }];
      }
      return [...settled, card];
    }
    case "question.resolved": {
      const at = lastIndex(
        blocks,
        (block) =>
          block.question?.requestId === event.requestId &&
          block.question.answers === undefined &&
          block.question.dismissed !== true,
      );
      if (at < 0) return blocks;
      const block = blocks[at]!;
      return replaceAt(blocks, at, {
        ...block,
        question: {
          ...block.question!,
          ...(event.answers ? { answers: event.answers } : { dismissed: true }),
        },
      });
    }
    case "session.error": {
      // The CLI says a failed turn twice: once as the assistant's text and
      // once as this error. Hiding the reply leaves the note. The block stays
      // put, because a transcript only grows at the end, and search skips it.
      const settled = settleTurn(blocks, "interrupted");
      const { blocks: kept, usage } = hideDuplicateReply(settled, event.message);
      // An error unless the writer said otherwise: an interruption the person asked for is quiet.
      return [...kept, { ...newBlock("system", event.message), kind: event.kind ?? "error", ...(usage ? { usage } : {}) }];
    }
    case "session.ended":
      return settleTurn(blocks, "interrupted");
    case "reply.quiet":
      return hideQuietReply(blocks);
    case "session.note":
      return [...settleStreaming(blocks), { ...newBlock("system", event.message), ...(event.kind ? { kind: event.kind } : {}) }];
    case "user.message": {
      const block: Block = {
        ...newBlock("user", event.text),
        ...(event.hidden ? { hidden: true } : {}),
        ...(event.files && event.files.length > 0 ? { files: event.files } : {}),
        ...(event.fromBot ? { fromBot: event.fromBot } : {}),
        ...(event.letterId ? { letterId: event.letterId } : {}),
        ...(event.letterKind ? { letterKind: event.letterKind } : {}),
      };
      return [...blocks, block];
    }
    case "system.message":
      return [
        // A card lands while the agent may be mid-sentence: its text is whole by now.
        ...(event.confirm ? settleStreaming(blocks) : blocks),
        {
          ...newBlock("system", event.text),
          ...(event.letterId ? { letterId: event.letterId } : {}),
          ...(event.kind ? { kind: event.kind } : {}),
          ...(event.confirm ? { confirm: event.confirm } : {}),
        },
      ];
    case "confirm.resolved": {
      const at = lastIndex(blocks, (block) => block.confirm?.id === event.confirmId);
      if (at < 0) return blocks;
      const block = blocks[at]!;
      return replaceAt(blocks, at, { ...block, text: event.text, confirm: { ...block.confirm!, state: event.state } });
    }
    default:
      return blocks;
  }
}

type AgentDetail = Extract<ToolDetail, { kind: "agent" }>;

/**
 * A call's new detail, keeping what only its subagent's own events fill in:
 * the call's updates know its input and its result, not its steps.
 */
function merged(old: ToolDetail | undefined, next: ToolDetail): ToolDetail {
  if (old?.kind !== "agent" || next.kind !== "agent") return next;
  const kept: Partial<AgentDetail> = {};
  if (next.output === undefined && old.output !== undefined) kept.output = old.output;
  if (next.background === undefined && old.background !== undefined) kept.background = old.background;
  if (next.state === undefined && old.state !== undefined) kept.state = old.state;
  if (next.activity === undefined && old.activity !== undefined) kept.activity = old.activity;
  if (next.steps === undefined && old.steps !== undefined) kept.steps = old.steps;
  return { ...next, ...kept };
}

/** The newest subagent call `callId`, changed by `change`; the rest as they were. */
function withSubagent(blocks: Block[], callId: string, change: (detail: AgentDetail) => AgentDetail): Block[] {
  const at = lastIndex(blocks, (block) => block.tool?.callId === callId && block.tool.detail?.kind === "agent");
  if (at < 0) return blocks;
  const block = blocks[at]!;
  const tool = block.tool!;
  return replaceAt(blocks, at, { ...block, tool: { ...tool, detail: change(tool.detail as AgentDetail) } });
}

/** What of a subagent's own events is a step: its words and its calls. */
function stepEvent(event: HarnessEvent): HarnessEvent | null {
  switch (event.type) {
    case "message.delta":
    case "message.completed":
    case "reasoning.delta":
    case "tool.started":
    case "tool.updated":
      return event;
    default:
      return null;
  }
}

export function isQuestionTool(name: string): boolean {
  return /^askuserquestion$/i.test(name);
}

/**
 * The reply of the turn now ending, when it says exactly what the error says.
 * Its cost moves onto the note, so "Worked" stays under the one line left.
 */
function hideDuplicateReply(blocks: Block[], message: string): { blocks: Block[]; usage?: TurnUsage } {
  const trimmed = message.trim();
  if (!trimmed) return { blocks };
  let start = 0;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (blocks[index]!.role === "user") {
      start = index + 1;
      break;
    }
  }
  for (let index = blocks.length - 1; index >= start; index -= 1) {
    const block = blocks[index]!;
    if (block.role !== "assistant" || block.sent || block.text.trim() !== trimmed) continue;
    const { usage, ...rest } = block;
    const next = blocks.slice();
    next[index] = { ...rest, hidden: true };
    return { blocks: next, ...(usage ? { usage } : {}) };
  }
  return { blocks };
}

/**
 * The reply of the turn now ending, when it is only the quiet marker: hidden, so no row, no search hit
 * and no line of anyone's reading shows it. Its cost moves onto the step before when that step is this
 * turn's and carries none; otherwise it stays on the hidden block, and the turn's cost is not lost.
 */
function hideQuietReply(blocks: Block[]): Block[] {
  let start = 0;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (blocks[index]!.role === "user") {
      start = index + 1;
      break;
    }
  }
  let at = -1;
  for (let index = blocks.length - 1; index >= start; index -= 1) {
    // What the bot sent on the way is a message of its own: the turn's answer is the text after it.
    if (blocks[index]!.role === "assistant" && !blocks[index]!.sent) {
      at = index;
      break;
    }
  }
  if (at < 0 || !isNoReply(blocks[at]!.text)) return blocks;
  const reply = blocks[at]!;
  const next = blocks.slice();
  const before = at > start ? blocks[at - 1]! : undefined;
  if (reply.usage && before && !before.hidden && !before.usage) {
    // The turn closed with the marker: its footer carries the closing time with it.
    const { usage, ...rest } = reply;
    next[at - 1] = { ...before, usage, ...(reply.at !== undefined ? { at: reply.at } : {}) };
    next[at] = { ...rest, hidden: true };
  } else {
    next[at] = { ...reply, hidden: true };
  }
  return next;
}

function appendStreaming(blocks: Block[], role: "assistant" | "reasoning", text: string): Block[] {
  const last = blocks.at(-1);
  if (last?.role === role && last.streaming) {
    return [...blocks.slice(0, -1), { ...last, text: last.text + text }];
  }
  return [...settleStreaming(blocks), { ...newBlock(role, text), streaming: true }];
}

/** What was chosen, once the card has done its job. */
export function answerSummary(block: Block): string {
  const ask = block.question;
  if (!ask) return "";
  if (ask.dismissed) return "Dismissed";
  if (!ask.answers) return "";
  return ask.questions.flatMap((q) => ask.answers?.[q.question] || []).join(", ");
}

/** One of a bot's offers, answered: the user's message that picked it, and which choice that was. */
export type ChoicePick = { answer: Block; index: number };

/**
 * The offers a click answered, by the offer's id. A pick is the user's own message, nothing attached, that says one
 * of an open offer's choices word for word: what a click sends. Typed the same, it reads the same to the bot, so it
 * is drawn as the pick too. Anything else the user says closes the offers unanswered.
 */
export function choicePicks(blocks: readonly Block[]): Map<string, ChoicePick> {
  const picks = new Map<string, ChoicePick>();
  let open: Block[] = [];
  for (const block of blocks) {
    if (block.hidden) continue;
    if (block.role === "assistant" && block.choices?.length) open.push(block);
    if (block.role !== "user") continue;
    if (!block.fromBot && !block.files?.length) {
      const said = block.text.trim();
      for (let at = open.length - 1; at >= 0; at -= 1) {
        const offer = open[at]!;
        const index = offer.choices!.findIndex((choice) => choice.label.trim() === said);
        if (index < 0) continue;
        picks.set(offer.id, { answer: block, index });
        break;
      }
    }
    open = [];
  }
  return picks;
}
