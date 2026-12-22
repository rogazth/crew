/**
 * Orchestration rows as events: every row that says one agent did something to
 * another (started it, wrote to it, heard back, stopped it) read into one shape,
 * so the transcript draws them all the same way. Pure: the caller passes the
 * chat's sessions and work list, and gets the events back.
 */
import type { Block } from "./blocks";
import type { PanelEntry } from "./backgroundPanel";
import { childState, resolveParty, type ChildState, type Party, type ThreadRef } from "./letters";
import { controlOf, exitedless, nativeName, nativeReport, sentOf, startedOf, waitedReport } from "./orchestration";
import { defaultEffortOf, EFFORT_LABELS, modelLabel, type Effort } from "./providers";
import { agentDetail, entryOfCall } from "./subagent";
import { reportAfter, type Row } from "./transcriptRows";
import type { Session } from "./types";
import type { Peer } from "../surfaces/chat/Beat";

/** Who the other party is to this chat: work it owns, a session it launched for the user, its own parent, or an equal. */
export type Rel = "child" | "launch" | "parent" | "peer";
/** What happened. */
export type Act = "start" | "finish" | "fail" | "stop" | "ask" | "out" | "in" | "brief" | "read" | "list" | "interrupt" | "other";

export type Ev = {
  rowId: string;
  /** The agent the event is about: its lane. */
  agent: string;
  rel: Rel;
  act: Act;
  peer: Peer;
  words?: string | undefined;
  /** Model and effort: what an agent's start says besides its name. */
  meta?: string | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  /** The line that started it: where its state is said. */
  starts?: boolean;
  note?: string | undefined;
  at?: number | undefined;
  /** Live, for a child or a launched session. */
  state?: ChildState | undefined;
  open?: (() => void) | undefined;
  /** A control row's own sentence. */
  sentence?: string | undefined;
  /** What came back, muted after the sentence: "last 12 messages". */
  suffix?: string | undefined;
  /** The letter it stands for: what a thread opened from it goes back to. */
  letter?: string | undefined;
  /** The other machine the agent is on, when it is not this chat's. */
  machine?: string | undefined;
  /** A message that had not reached that machine when it was sent: its line says how it goes now. */
  waiting?: boolean | undefined;
  /** What it was asked to do: the prompt it was started with. */
  task?: string | undefined;
};

/** What `eventsOf` needs to know about the chat the rows are in. */
export type OrchCtx = {
  sessions: readonly Session[];
  ownerId: string | undefined;
  ownerName: string;
  entries: readonly PanelEntry[];
  openAgent: (id: string, o?: { focus?: string }) => void;
  openThread: (thread: ThreadRef) => void;
  owner: Party | null;
};

/**
 * A session note that says what another agent did to this one: "Created by X"
 * is who started it, "Stopped by X…" who stopped it. Null for any other note,
 * which stays the note it was.
 */
export type NoteBeatOf = { kind: "created" | "stopped"; by: string };
export function noteBeatOf(text: string): NoteBeatOf | null {
  const created = /^Created by (.+)$/.exec(text);
  if (created) return { kind: "created", by: created[1]! };
  // The short form is what is written now; the long one is in chats already saved.
  const stopped = /^Stopped by (.+?)(?:\. The session has exited; its transcript stays here\.)?$/.exec(text);
  return stopped ? { kind: "stopped", by: stopped[1]! } : null;
}

/** The row kinds `eventsOf` reads. */
export const ORCH_KINDS = new Set<Row["kind"]>(["letter", "control", "subagent", "started", "report"]);

/** How the chat's owner relates to a session: its child, a session it launched, its parent, else an equal. */
export function relOf(ctx: OrchCtx, id: string | undefined): Rel {
  const s = id ? ctx.sessions.find((r) => r.id === id) : undefined;
  if (!s) return "peer";
  if (s.parentId && s.parentId === ctx.ownerId) return "child";
  if (s.launchedBy && s.launchedBy === ctx.ownerId) return "launch";
  const me = ctx.sessions.find((r) => r.id === ctx.ownerId);
  if (me?.parentId === id) return "parent";
  return "peer";
}

/** A session or a bot as the chat's sessions know it: by id, else by name when the call named it by name only. */
export function peerOf(sessions: readonly Session[], id: string | undefined, name: string, provider?: string): Peer {
  const s = id ? sessions.find((r) => r.id === id) : sessions.find((r) => r.name === name);
  return { id: id ?? s?.id, name: s?.name ?? name, provider: s?.provider ?? provider, bot: s ? s.kind === "bot" : undefined };
}

/** What a work-list entry's state reads as for an agent's row. */
function entryState(e: PanelEntry): ChildState {
  return e.state === "running" ? (e.attention ? "question" : "working") : e.state === "failed" ? "failed" : e.state === "stopped" ? "stopped" : "reported";
}

/** Where it stands as the work list says (the right panel's words), else from its row. */
function stateOf(ctx: OrchCtx, id: string | undefined): ChildState | undefined {
  const e = id ? ctx.entries.find((x) => x.id === `session:${id}`) : undefined;
  if (e) return entryState(e);
  const s = id ? ctx.sessions.find((r) => r.id === id) : undefined;
  return s && s.kind !== "bot" ? childState(s) : undefined;
}

/** Where a click on an agent goes: its own view when this chat owns it, else the pair's conversation. */
export function opener(ctx: OrchCtx, id: string | undefined, name: string, letter?: string): (() => void) | undefined {
  if (!id || !ctx.sessions.some((r) => r.id === id)) return undefined;
  const focus = letter ? { focus: letter } : undefined;
  if (relOf(ctx, id) !== "peer" || ctx.entries.some((e) => e.id === `session:${id}`)) return () => ctx.openAgent(id, focus);
  const owner = ctx.owner;
  if (!owner) return () => ctx.openAgent(id, focus);
  return () => ctx.openThread({ a: owner, b: resolveParty({ id, name }, ctx.sessions, owner.id), ...(focus ?? {}) });
}

/**
 * Model and effort, always both. The effort is what it was started at; when it
 * was left to the default, the default for that model; a native subagent, whose
 * CLI never says, thinks at its parent's.
 */
function modelEffort(ctx: OrchCtx, id: string | undefined, entry?: PanelEntry): { model?: string; effort?: string } {
  const e = entry ?? (id ? ctx.entries.find((x) => x.id === `session:${id}`) : undefined);
  const s = id ? ctx.sessions.find((r) => r.id === id) : undefined;
  const parent = ctx.sessions.find((r) => r.id === ctx.ownerId);
  const provider = e?.provider ?? s?.provider ?? parent?.provider;
  const modelId = (e?.model ?? s?.model ?? "").replace(/-\d{8}$/, "");
  if (!provider || !modelId) return {};
  let effort = e?.effort || s?.effort || "";
  if (!effort && e?.origin === "native") effort = parent?.effort || defaultEffortOf(parent?.provider ?? provider, parent?.model ?? modelId);
  if (!effort) effort = defaultEffortOf(provider, modelId);
  const label = effort ? (EFFORT_LABELS[effort as Effort]?.toLowerCase() ?? effort) : undefined;
  return { model: modelLabel(provider, modelId), ...(label ? { effort: label } : {}) };
}

function metaOf(ctx: OrchCtx, id: string | undefined, entry?: PanelEntry): { meta?: string; model?: string; effort?: string } {
  const { model, effort } = modelEffort(ctx, id, entry);
  return model ? { meta: [model, effort].filter(Boolean).join(" "), model, ...(effort ? { effort } : {}) } : {};
}

/** A report whose text says the agent's turn failed. */
export const failedText = (text: string) => /^Its turn failed/.test(text);

/** Every orchestration row, as events. Null: not one of ours (drawn as before). */
export function eventsOf(row: Row, next: Row | undefined, ctx: OrchCtx): Ev[] | null {
  if (!ORCH_KINDS.has(row.kind) || row.kind === "fold" || !("block" in row)) return null;
  const block: Block = row.block;
  const base = { rowId: block.id, at: block.at };
  switch (row.kind) {
    case "started": {
      const started = startedOf(block);
      if (!started) return null;
      // The call before its input has arrived names no one yet ("new session", no prompt): its line waits for
      // the name, rather than drawing a stand-in that changes under the reader a moment later.
      if (started.kind !== "sessions" && !started.target.id && !started.prompt && block.tool?.status === "pending" && block.tool.detail?.kind === "message" && !block.tool.detail.toName) return [];
      const done = reportAfter(row, next);
      const targets = started.kind === "sessions" ? started.targets : [started.target];
      return targets.map((t) => {
        const s = t.id ? ctx.sessions.find((r) => r.id === t.id) : ctx.sessions.find((r) => r.name === t.name && (r.parentId === ctx.ownerId || r.launchedBy === ctx.ownerId));
        const id = t.id ?? s?.id;
        const rel: Rel = started.kind === "subagent" ? "child" : "launch";
        return {
          ...base,
          agent: id ?? t.name,
          rel,
          act: t.note ? "fail" : done ? (failedText(done.text) ? "fail" : "finish") : "start",
          peer: peerOf(ctx.sessions, id, t.name, t.provider),
          words: t.note,
          ...metaOf(ctx, id),
          starts: true,
          state: stateOf(ctx, id),
          task: started.kind !== "sessions" ? started.prompt : undefined,
          open: opener(ctx, id, t.name),
        };
      });
    }
    case "subagent": {
      const detail = agentDetail(block);
      if (!detail) return null;
      const entry = entryOfCall(ctx.entries, block);
      const done = reportAfter(row, next);
      const provider = entry?.provider ?? ctx.sessions.find((r) => r.id === ctx.ownerId)?.provider;
      return [
        {
          ...base,
          agent: entry?.id ?? block.id,
          rel: "child",
          act: done ? "finish" : "start",
          peer: { name: nativeName(detail), provider },
          ...metaOf(ctx, undefined, entry),
          starts: true,
          state: entry ? entryState(entry) : undefined,
          task: detail.prompt,
          open: entry ? () => ctx.openAgent(entry.id) : undefined,
        },
      ];
    }
    case "report": {
      const native = agentDetail(block);
      if (native) {
        const entry = entryOfCall(ctx.entries, block);
        return [{ ...base, agent: entry?.id ?? block.id.replace(/:report$/, ""), rel: "child", act: "finish", peer: { name: nativeName(native), provider: entry?.provider }, words: nativeReport(block) ?? "", open: entry ? () => ctx.openAgent(entry.id) : undefined }];
      }
      const waited = waitedReport(block);
      if (waited) {
        const started = startedOf(block);
        const t = started && started.kind !== "sessions" ? started.target : undefined;
        if (!t) return null;
        return [{ ...base, agent: t.id ?? t.name, rel: "child", act: "finish", peer: peerOf(ctx.sessions, t.id, t.name, t.provider), words: waited, open: opener(ctx, t.id, t.name) }];
      }
      const from = block.fromBot;
      if (!from) return null;
      const text = exitedless(block);
      return [
        {
          ...base,
          agent: from.id,
          rel: relOf(ctx, from.id) === "launch" ? "launch" : "child",
          act: failedText(text) ? "fail" : "finish",
          peer: peerOf(ctx.sessions, from.id, from.name),
          words: failedText(text) ? text.replace(/^Its turn failed:\s*/, "").split("\n")[0] : text,
          state: stateOf(ctx, from.id),
          open: opener(ctx, from.id, from.name, block.letterId),
        },
      ];
    }
    case "control": {
      const c = controlOf(block);
      if (!c) return null;
      const t = c.target;
      const act: Act = c.icon === "stop" ? "stop" : c.icon === "read" ? "read" : c.icon === "list" ? "list" : c.icon === "interrupt" ? "interrupt" : "other";
      return [
        {
          ...base,
          agent: t?.id ?? t?.name ?? block.id,
          rel: t ? relOf(ctx, t.id) : "peer",
          act,
          peer: t ? peerOf(ctx.sessions, t.id, t.name, t.provider) : { name: "" },
          sentence: c.before.trim(),
          note: c.after.trim() || undefined,
          suffix: c.suffix,
          state: stateOf(ctx, t?.id),
          open: t ? opener(ctx, t.id, t.name) : undefined,
        },
      ];
    }
    case "letter": {
      if (block.role === "tool") {
        const sent = sentOf(block);
        if (!sent) return null;
        return [
          {
            ...base,
            agent: sent.to.id ?? sent.to.name,
            rel: relOf(ctx, sent.to.id),
            act: "out",
            peer: peerOf(ctx.sessions, sent.to.id, sent.to.name, sent.to.provider),
            words: sent.text,
            letter: sent.letterId,
            note: sent.delivery ?? undefined,
            ...(sent.machine ? { machine: sent.machine } : {}),
            ...(sent.waiting ? { waiting: true } : {}),
            state: stateOf(ctx, sent.to.id),
            open: opener(ctx, sent.to.id, sent.to.name, sent.letterId),
          },
        ];
      }
      const from = block.fromBot;
      if (block.role !== "user" || !from) return null;
      const asks = block.letterKind === "question" || block.letterKind === "approval";
      const state = stateOf(ctx, from.id);
      return [
        {
          ...base,
          agent: from.id,
          rel: block.letterKind === "started" ? "parent" : relOf(ctx, from.id),
          act: block.letterKind === "started" ? "brief" : asks ? "ask" : "in",
          peer: peerOf(ctx.sessions, from.id, from.name),
          words: exitedless(block),
          letter: block.letterId,
          state,
          note: asks && state === "question" ? "waiting for an answer" : undefined,
          ...(from.machine ? { machine: from.machine } : {}),
          open: opener(ctx, from.id, from.name, block.letterId),
        },
      ];
    }
    default:
      return null;
  }
}

export type StateKind = "working" | "done" | "failed" | "stopped" | "waiting";
export type Standing = { kind: StateKind; working: boolean };

/**
 * How an agent stands now, said by its glyph alone: no word follows it.
 * An exited subagent is not a stopped one: it exits once it has reported, and a
 * message resumes it, so it reads as its work being done.
 */
export function standingOf(ev: Ev): Standing {
  const s = ev.act === "finish" ? "reported" : ev.act === "fail" ? "failed" : ev.state;
  switch (s) {
    case "reported":
    case "exited":
      return { kind: "done", working: false };
    case "failed":
      return { kind: "failed", working: false };
    case "stopped":
      return { kind: "stopped", working: false };
    // A subagent's question or approval is its parent's to settle: to you it is still at work.
    // A session started for you is yours: what it waits on is you, said by the blue dot alone.
    case "question":
    case "approval":
      return ev.rel === "launch" ? { kind: "waiting", working: false } : { kind: "working", working: true };
    default:
      return { kind: "working", working: true };
  }
}

/** What was written, to whom or by whom: a message, a question, a brief. Not `letters.isLetter`, which asks it of a block. */
export const isLetterEv = (ev: Ev) => ev.act === "out" || ev.act === "in" || ev.act === "ask" || ev.act === "brief";

/**
 * A report in this transcript settles how an agent ended, whatever its row says
 * now: a Crew subagent exits once it has reported, and its row reads exited.
 */
export function settledBy(rows: readonly Row[]): Map<string, ChildState> {
  const out = new Map<string, ChildState>();
  for (const row of rows) {
    if (row.kind === "control") {
      const c = controlOf(row.block);
      if (c?.icon === "stop" && c.target?.id) out.set(c.target.id, "stopped");
      continue;
    }
    if (row.kind !== "report") continue;
    const from = row.block.fromBot?.id;
    if (from) out.set(from, failedText(exitedless(row.block)) ? "failed" : "reported");
  }
  return out;
}

/** Not drawn at all: an agent's report, failure, stop, question or a look at it. Its start line and the composer say it. */
export const hiddenEv = (ev: Ev) => ev.rel === "child" && !ev.starts && ev.act !== "out";
