import { describe, expect, it, vi } from "vitest";
import type { Block } from "./blocks";
import type { PanelEntry } from "./backgroundPanel";
import type { ToolDetail } from "./protocol";
import type { Session } from "./types";
import {
  eventsOf,
  failedText,
  hiddenEv,
  isLetterEv,
  noteBeatOf,
  opener,
  peerOf,
  relOf,
  settledBy,
  standingOf,
  type Act,
  type Ev,
  type OrchCtx,
  type Rel,
} from "./orchestrationEvents";
import type { Row } from "./transcriptRows";

const session = (id: string, extra: Partial<Session> = {}): Session =>
  ({ id, name: id, kind: "child", provider: "claude", model: "", effort: "", status: "idle", createdAt: 1, ...extra }) as Session;

const ME = session("me", { kind: "terminal" });
const sessions: Session[] = [
  ME,
  session("kid", { name: "Kid", parentId: "me" }),
  session("launched", { name: "Launched", launchedBy: "me" }),
  session("boss", { name: "Boss", kind: "terminal" }),
  session("rev", { name: "Reviewer", kind: "bot" }),
];
const withParent = [session("me", { kind: "child", parentId: "boss" }), ...sessions.slice(1)];

const ctxOf = (over: Partial<OrchCtx> = {}): OrchCtx => ({
  sessions,
  ownerId: "me",
  ownerName: "Me",
  entries: [],
  openAgent: vi.fn(),
  openThread: vi.fn(),
  owner: { id: "me", name: "Me", kind: "session" },
  ...over,
});

let n = 0;
const tool = (detail: ToolDetail, extra: Partial<Block> = {}): Block => {
  n += 1;
  return { id: `t${n}`, role: "tool", text: "", at: 5_000, tool: { callId: `c${n}`, name: "x", title: "x", status: "completed", detail }, ...extra };
};
const letterIn = (id: string, kind: string, text = "hi"): Block => {
  n += 1;
  return { id: `l${n}`, role: "user", text, letterId: `L${n}`, letterKind: kind, fromBot: { id, name: id, kind: "session" } } as Block;
};
const only = (row: Row, next?: Row, ctx = ctxOf()): Ev => {
  const evs = eventsOf(row, next, ctx);
  expect(evs).toHaveLength(1);
  return evs![0]!;
};

describe("relOf and peerOf", () => {
  it("tells a child, a launched session, a parent and an equal apart", () => {
    const rel = (id: string | undefined, ctx = ctxOf()) => relOf(ctx, id);
    expect(rel("kid")).toBe("child");
    expect(rel("launched")).toBe("launch");
    expect(rel("boss", ctxOf({ sessions: withParent }))).toBe("parent");
    expect(rel("rev")).toBe("peer");
    expect(rel("nobody")).toBe("peer");
    expect(rel(undefined)).toBe("peer");
  });

  it("finds a party by id, else by name, and keeps what the call said when it is not a session", () => {
    expect(peerOf(sessions, "rev", "x")).toMatchObject({ id: "rev", name: "Reviewer", bot: true });
    expect(peerOf(sessions, undefined, "Kid")).toMatchObject({ id: "kid", bot: false });
    expect(peerOf(sessions, undefined, "Ghost", "codex")).toEqual({ id: undefined, name: "Ghost", provider: "codex", bot: undefined });
  });
});

describe("what a start becomes", () => {
  const delegate = (extra: Partial<Extract<ToolDetail, { kind: "message" }>> = {}) =>
    tool({ kind: "message", to: "Kid", toId: "kid", toName: "Kid", text: "look at the lock", what: "start", ...extra });

  it("is a child's start, carrying its prompt and where it stands", () => {
    const ev = only({ kind: "started", block: delegate() });
    expect(ev).toMatchObject({ agent: "kid", rel: "child", act: "start", starts: true, task: "look at the lock", peer: { name: "Kid" } });
    expect(ev.open).toBeTypeOf("function");
  });

  it("draws nothing while the call's input has not arrived, so no stand-in name shows first", () => {
    const waiting = tool({ kind: "message", to: "new session", text: "", what: "start" }, { tool: { callId: "cw", name: "x", title: "x", status: "pending", detail: { kind: "message", to: "new session", text: "", what: "start" } } });
    expect(eventsOf({ kind: "started", block: waiting }, undefined, ctxOf())).toEqual([]);
    const named = tool({ kind: "message", to: "Kid", text: "look", what: "start" }, { tool: { callId: "cn", name: "x", title: "x", status: "pending", detail: { kind: "message", to: "Kid", text: "look", what: "start" } } });
    expect(eventsOf({ kind: "started", block: named }, undefined, ctxOf())).toHaveLength(1);
  });

  it("reads the work list's state before the session's own", () => {
    const entry = { id: "session:kid", state: "running", attention: "question" } as unknown as PanelEntry;
    expect(only({ kind: "started", block: delegate() }, undefined, ctxOf({ entries: [entry] })).state).toBe("question");
    const ended = { id: "session:kid", state: "stopped" } as unknown as PanelEntry;
    expect(only({ kind: "started", block: delegate() }, undefined, ctxOf({ entries: [ended] })).state).toBe("stopped");
  });

  it("finishes or fails once the report that follows it says so", () => {
    const start: Row = { kind: "started", block: delegate() };
    const ok: Row = { kind: "report", block: { ...letterIn("kid", "report", "Found it."), id: `${start.block.id}:report` } };
    const bad: Row = { kind: "report", block: { ...letterIn("kid", "report", "Its turn failed: boom"), id: `${start.block.id}:report` } };
    expect(only(start, ok).act).toBe("finish");
    expect(only(start, bad).act).toBe("fail");
  });

  it("is a launch when the sessions are the user's, one event per session, and a failed entry fails", () => {
    const block = tool({ kind: "crew", verb: "start_sessions", targets: [{ id: "launched", name: "Launched" }, { name: "Broken", note: "no such model" }] });
    const evs = eventsOf({ kind: "started", block }, undefined, ctxOf())!;
    expect(evs.map((e) => [e.rel, e.act, e.agent])).toEqual([
      ["launch", "start", "launched"],
      ["launch", "fail", "Broken"],
    ]);
    expect(evs[1]!.words).toBe("no such model");
  });

  it("finds a session the call named only by name, if this chat started it", () => {
    const block = tool({ kind: "message", to: "Kid", toName: "Kid", text: "go", what: "start" });
    expect(only({ kind: "started", block }).agent).toBe("kid");
  });

  it("draws a native subagent's call and its card the same, a child that starts", () => {
    const block = tool({ kind: "agent", description: "Explore the repo", prompt: "Look around" });
    const ev = only({ kind: "subagent", block });
    expect(ev).toMatchObject({ rel: "child", act: "start", starts: true, task: "Look around", peer: { name: "Explore the repo" } });
    expect(ev.open).toBeUndefined();
  });
});

describe("what a letter becomes", () => {
  it("reads what this chat sent as an out, with how it went over", () => {
    const block = tool({ kind: "message", to: "rev", toId: "rev", toName: "rev", text: "review W1", what: "message", delivery: "queued", letterId: "L1" });
    expect(only({ kind: "letter", block })).toMatchObject({ rel: "peer", act: "out", words: "review W1", note: "queued", peer: { bot: true } });
  });

  it("reads what arrives as a message, a question or a brief from its parent", () => {
    const ctx = ctxOf({ sessions: withParent });
    expect(only({ kind: "letter", block: letterIn("rev", "message") }, undefined, ctx)).toMatchObject({ rel: "peer", act: "in" });
    expect(only({ kind: "letter", block: letterIn("rev", "question") }, undefined, ctx).act).toBe("ask");
    expect(only({ kind: "letter", block: letterIn("boss", "started") }, undefined, ctx)).toMatchObject({ rel: "parent", act: "brief" });
  });

  it("says a question is still waiting only while its asker is", () => {
    const waiting = { id: "session:launched", state: "running", attention: "question" } as unknown as PanelEntry;
    const ev = only({ kind: "letter", block: letterIn("launched", "question") }, undefined, ctxOf({ entries: [waiting] }));
    expect(ev.note).toBe("waiting for an answer");
    expect(only({ kind: "letter", block: letterIn("launched", "question") }).note).toBeUndefined();
  });

  it("is not ours when a plain user message or a tool that did not send", () => {
    const plain: Block = { id: "u", role: "user", text: "hello" };
    expect(eventsOf({ kind: "letter", block: plain }, undefined, ctxOf())).toBeNull();
    expect(eventsOf({ kind: "message", block: plain }, undefined, ctxOf())).toBeNull();
    expect(eventsOf({ kind: "letter", block: tool({ kind: "message", to: "x", text: "", what: "message", error: "no" }) }, undefined, ctxOf())).toBeNull();
  });
});

describe("reports and control rows", () => {
  it("reads a report from a launched session as a launch, from a child as a child, and a failure as a fail", () => {
    expect(only({ kind: "report", block: letterIn("launched", "report", "Done.") })).toMatchObject({ rel: "launch", act: "finish", words: "Done." });
    expect(only({ kind: "report", block: letterIn("kid", "report", "Done.") }).rel).toBe("child");
    expect(only({ kind: "report", block: letterIn("kid", "report", "Its turn failed: claude exited\nWhat it said last:") })).toMatchObject({ act: "fail", words: "claude exited" });
  });

  it("drops the exit lead from a report's words", () => {
    expect(only({ kind: "report", block: letterIn("kid", "report", "It exited (code 0). All good.") }).words).toBe("All good.");
  });

  it("reads each control verb as the act it was, and keeps the target", () => {
    const control = (verb: string, extra = {}) => tool({ kind: "crew", verb, targets: [{ id: "kid", name: "Kid" }], ...extra });
    const act = (verb: string): Act => only({ kind: "control", block: control(verb) }).act;
    expect([act("stop_session"), act("read_session"), act("interrupt_session")]).toEqual(["stop", "read", "interrupt"]);
    const rename = only({ kind: "control", block: control("update_session", { note: "rename", text: "New" }) });
    expect(rename).toMatchObject({ act: "other", sentence: "Renamed", note: "to New", peer: { name: "Kid" } });
    const list = only({ kind: "control", block: tool({ kind: "crew", verb: "list_peers", targets: [] }) });
    expect(list).toMatchObject({ act: "list", rel: "peer", peer: { name: "" } });
  });
});

describe("standingOf", () => {
  const ev = (act: Act, rel: Rel, state?: Ev["state"]): Ev => ({ rowId: "r", agent: "a", rel, act, peer: { name: "A" }, state });

  it("says how it ended before what the live row says", () => {
    expect(standingOf(ev("finish", "child", "working"))).toEqual({ kind: "done", working: false });
    expect(standingOf(ev("fail", "child", "working")).kind).toBe("failed");
    expect(standingOf(ev("start", "child", "stopped")).kind).toBe("stopped");
  });

  it("reads an exited subagent as done, not stopped: it exits once it has reported and a message resumes it", () => {
    expect(standingOf(ev("start", "child", "exited"))).toEqual({ kind: "done", working: false });
    expect(standingOf(ev("start", "launch", "exited")).working).toBe(false);
  });

  it("keeps a subagent's question or approval from reaching the user, and a launched session's waits on them", () => {
    expect(standingOf(ev("start", "child", "question"))).toEqual({ kind: "working", working: true });
    expect(standingOf(ev("start", "child", "approval")).working).toBe(true);
    expect(standingOf(ev("start", "launch", "question"))).toEqual({ kind: "waiting", working: false });
  });

  it("is working when nothing says otherwise", () => {
    expect(standingOf(ev("start", "child")).kind).toBe("working");
    expect(standingOf(ev("start", "child", "starting")).kind).toBe("working");
  });
});

describe("what the transcript keeps", () => {
  const ev = (rel: Rel, act: Act, starts = false): Ev => ({ rowId: "r", agent: "a", rel, act, peer: { name: "A" }, starts });

  it("calls a letter what was written, sent, asked or briefed, whoever the other party is", () => {
    expect(isLetterEv(ev("peer", "in"))).toBe(true);
    expect(isLetterEv(ev("parent", "brief"))).toBe(true);
    expect(isLetterEv(ev("child", "out"))).toBe(true);
    expect(isLetterEv(ev("launch", "ask"))).toBe(true);
    expect(isLetterEv(ev("child", "finish"))).toBe(false);
  });

  it("does not take a look at a peer, or listing who is there, for a letter", () => {
    expect(isLetterEv(ev("peer", "read"))).toBe(false);
    expect(isLetterEv(ev("peer", "list"))).toBe(false);
    expect(isLetterEv(ev("peer", "stop"))).toBe(false);
  });

  it("hides a child's own report, stop or look, never its start or what this chat wrote to it", () => {
    expect(hiddenEv(ev("child", "finish"))).toBe(true);
    expect(hiddenEv(ev("child", "stop"))).toBe(true);
    expect(hiddenEv(ev("child", "start", true))).toBe(false);
    expect(hiddenEv(ev("child", "out"))).toBe(false);
    expect(hiddenEv(ev("launch", "finish"))).toBe(false);
  });

  it("knows a failed turn by its lead", () => {
    expect(failedText("Its turn failed: x")).toBe(true);
    expect(failedText("It exited (code 1).")).toBe(false);
  });

  it("settles how an agent ended from the reports and stops in the rows", () => {
    const stop = tool({ kind: "crew", verb: "stop_session", targets: [{ id: "launched", name: "Launched" }] });
    const rows: Row[] = [
      { kind: "report", block: letterIn("kid", "report", "Done.") },
      { kind: "report", block: letterIn("rev", "report", "Its turn failed: x") },
      { kind: "control", block: stop },
      { kind: "message", block: { id: "m", role: "assistant", text: "ok" } },
    ];
    expect([...settledBy(rows)]).toEqual([
      ["kid", "reported"],
      ["rev", "failed"],
      ["launched", "stopped"],
    ]);
  });
});

describe("opener", () => {
  it("opens an agent this chat owns, or one on its work list, in its own view", () => {
    const ctx = ctxOf();
    opener(ctx, "kid", "Kid", "L3")!();
    expect(ctx.openAgent).toHaveBeenCalledWith("kid", { focus: "L3" });
    const listed = { id: "session:rev" } as unknown as PanelEntry;
    const ctx2 = ctxOf({ entries: [listed] });
    opener(ctx2, "rev", "Reviewer")!();
    expect(ctx2.openAgent).toHaveBeenCalledWith("rev", undefined);
  });

  it("opens an equal's conversation with this chat, and nothing for a session it does not know", () => {
    const ctx = ctxOf();
    opener(ctx, "rev", "Reviewer")!();
    expect(ctx.openThread).toHaveBeenCalledOnce();
    expect(ctx.openAgent).not.toHaveBeenCalled();
    expect(opener(ctx, "nobody", "Ghost")).toBeUndefined();
    expect(opener(ctx, undefined, "Ghost")).toBeUndefined();
  });
});

describe("noteBeatOf", () => {
  it("reads who started or stopped this session from the note, and nothing else", () => {
    expect(noteBeatOf("Created by Conductor")).toEqual({ kind: "created", by: "Conductor" });
    expect(noteBeatOf("Stopped by Conductor. The session has exited; its transcript stays here.")).toEqual({ kind: "stopped", by: "Conductor" });
    expect(noteBeatOf("Stopped by Conductor")).toEqual({ kind: "stopped", by: "Conductor" });
    expect(noteBeatOf("Context compacted")).toBeNull();
  });
});
