import { describe, expect, it } from "vitest";
import type { Block } from "./blocks";
import type { ToolDetail } from "./protocol";
import { exitedless, controlOf, defaultSessionName, deliveryNote, nativeName, nativeReport, sentOf, startedOf, startedSession } from "./orchestration";
import { foldTurns, groupRows, speaker, type Row } from "./transcriptRows";

const tool = (detail: ToolDetail): Block => ({
  id: "t",
  role: "tool",
  text: "",
  tool: { callId: "c", name: "x", title: "x", status: "completed", detail },
});

describe("agent cards", () => {
  it("names a native subagent by what it was for, else its type", () => {
    expect(nativeName({ kind: "agent", description: "Explore the repo", agentType: "Explore" })).toBe("Explore the repo");
    expect(nativeName({ kind: "agent", description: " ", agentType: "Explore" })).toBe("Explore");
  });

  it("has a report only once the call brought something back", () => {
    expect(nativeReport(tool({ kind: "agent", description: "d", output: "  4 callers " }))).toBe("4 callers");
    expect(nativeReport(tool({ kind: "agent", description: "d" }))).toBeNull();
  });
});

describe("what a Crew call started", () => {
  it("reads delegate as a subagent, start_session as a session and start_sessions as several", () => {
    const message = (what: string) => tool({ kind: "message", to: "scout", text: "go", what, toId: "s1", toName: "Scout" });
    expect(startedOf(message("start"))).toMatchObject({ kind: "subagent", target: { id: "s1", name: "Scout" } });
    expect(startedOf(message("launch"))).toMatchObject({ kind: "session" });
    expect(startedOf(message("handoff"))).toBeNull();
    expect(startedOf(tool({ kind: "message", to: "x", text: "", what: "start", error: "no" }))).toBeNull();
    expect(startedOf(tool({ kind: "crew", verb: "start_sessions", targets: [{ name: "a" }] }))).toMatchObject({ kind: "sessions" });
    expect(startedOf(tool({ kind: "crew", verb: "read_session", targets: [] }))).toBeNull();
  });

  it("finds the session a call made before the call answers", () => {
    const call = { ...tool({ kind: "message", to: "scout", text: "look around the repo", what: "start" }), at: 10_000 };
    const started = startedOf(call);
    if (started?.kind !== "subagent") throw new Error("not a start");
    const row = (id: string, name: string, at: number, parentId = "me") => ({ id, name, provider: "claude", createdAt: at, parentId });
    // An older child of the same name is not this call's; a stranger's is nobody's here.
    const rows = [row("old", "scout", 1_000), row("theirs", "scout", 10_500, "other"), row("new", "scout", 10_400)];
    expect(startedSession(rows, "me", call, started)?.id).toBe("new");
    // A call that named none: the name Crew gave it.
    const unnamed = { ...call, tool: { ...call.tool!, detail: { kind: "message" as const, to: "claude", text: "look around the repo", what: "start" } } };
    const loose = startedOf(unnamed);
    if (loose?.kind !== "subagent") throw new Error("not a start");
    expect(startedSession([row("x", "claude: look around the repo", 10_100)], "me", unnamed, loose)?.id).toBe("x");
    // An answered call names its session itself.
    expect(startedSession(rows, "me", call, { ...started, target: { ...started.target, id: "s9" } })).toBeUndefined();
  });

  it("names an unnamed session as Crew does", () => {
    expect(defaultSessionName("codex", "fix the  flaky test in the parser module now")).toBe("codex: fix the flaky test in the");
    expect([...defaultSessionName("claude", "a".repeat(30) + " " + "b".repeat(30))].length).toBe(48);
  });

});

describe("the rows a transcript groups into", () => {
  let next = 0;
  const block = (role: Block["role"], text: string, extra: Partial<Block> = {}): Block => {
    next += 1;
    return { id: `b${next}`, role, text, ...extra };
  };
  const kinds = (rows: Row[]) => rows.map((row) => row.kind);
  const call = (name: string, detail: ToolDetail, status: "pending" | "completed" = "completed") =>
    block("tool", name, { tool: { callId: `c${next}`, name, title: name, status, detail } });
  const agent = (extra: Record<string, unknown> = {}) =>
    call("Task", { kind: "agent", description: "Explore", prompt: "Look around", ...extra } as never);
  const scout = { id: "s1", name: "scout", kind: "session" };

  it("draws a native subagent call as a row of its own, foreground or background, out of the group around it", () => {
    const rows = groupRows([block("tool", "npm test"), agent(), agent({ background: true }), block("tool", "npm run lint")]);
    expect(kinds(rows)).toEqual(["activity", "subagent", "subagent", "activity"]);
  });

  it("draws delegate, start_session and start_sessions as started rows, and keeps a handoff and a refusal as they were", () => {
    const start = (what: string, extra: Record<string, unknown> = {}) =>
      call("delegate", { kind: "message", to: "scout", text: "go", what, letterId: `L${next}`, toId: `s${next}`, toName: "scout", ...extra } as never);
    const rows = groupRows([
      start("start"),
      start("launch"),
      call("start_sessions", { kind: "crew", verb: "start_sessions", targets: [{ id: "a", name: "a" }, { name: "b", note: "no repo" }] }),
      start("handoff"),
      start("start", { error: "nope", letterId: undefined }),
    ]);
    expect(kinds(rows)).toEqual(["started", "started", "started", "letter", "refused"]);
  });

  it("drops the note a start leaves, by the letter or by the session it names", () => {
    const delegated = call("delegate", { kind: "message", to: "scout", text: "go", what: "start", letterId: "L1", toId: "s1", toName: "scout" });
    const unanswered = call("delegate", { kind: "message", to: "lint", text: "go", what: "start" }, "pending");
    const rows = groupRows([
      delegated,
      block("system", "Delegated to subagent scout (s1)", { letterId: "L1" }),
      unanswered,
      block("system", "Delegated to subagent lint (s2)", { letterId: "L2" }),
    ]);
    // The second note stays: no row names s2, and it is the only trace the start left.
    expect(kinds(rows)).toEqual(["started", "started", "letter"]);
  });

  it("draws a report letter as a report row, and a plain letter as a letter", () => {
    const report = block("user", "4 callers", { fromBot: scout, letterId: "L9", letterKind: "report" });
    const plain = block("user", "fyi", { fromBot: scout, letterId: "L10", letterKind: "message" });
    const rows = groupRows([report, plain]);
    expect(kinds(rows)).toEqual(["report", "letter"]);
    expect(speaker(rows[0]!)).toBe("meta");
  });

  it("still starts a turn at a report, and leaves a subagent, a start and a report on the rail when the turn folds; the line (copy, the time) closes the turn the report woke", () => {
    const report = block("user", "done", { fromBot: scout, letterId: "L9", letterKind: "report" });
    const rows = foldTurns(
      groupRows([
        block("user", "go", { at: 1_000 }),
        block("tool", "a"),
        agent(),
        call("delegate", { kind: "message", to: "x", text: "go", what: "start", letterId: "L1" }),
        block("tool", "b"),
        block("assistant", "all done", { at: 5_000 }),
        report,
        block("assistant", "thanks", { at: 6_000 }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "subagent", "started", "message", "report", "message", "footer"]);
  });
});

describe("control rows", () => {
  const crew = (verb: string, rest: Partial<Extract<ToolDetail, { kind: "crew" }>> = {}): Block =>
    tool({ kind: "crew", verb, targets: [{ id: "s1", name: "billing-ui" }], ...rest });
  const sentence = (block: Block) => {
    const control = controlOf(block);
    if (!control) return null;
    const line = `${control.before}${control.target ? ` [${control.target.name}]` : ""}${control.after}`;
    return control.suffix ? `${line} | ${control.suffix}` : line;
  };

  it("says each verb in one line, what the answer added apart", () => {
    expect(sentence(crew("interrupt_session", { text: "use the component" }))).toBe("Interrupted [billing-ui] and redirected it");
    expect(sentence(crew("interrupt_session"))).toBe("Interrupted [billing-ui]");
    expect(sentence(crew("interrupt_session", { note: "idle" }))).toBe("Interrupted [billing-ui]");
    expect(sentence(crew("read_session", { count: 12 }))).toBe("Read [billing-ui] | last 12 messages");
    expect(sentence(crew("read_session", { count: 1 }))).toBe("Read [billing-ui] | last message");
    expect(sentence(crew("read_session"))).toBe("Read [billing-ui]");
    expect(sentence(tool({ kind: "crew", verb: "list_peers", targets: [], count: 7, note: "3 sessions, 1 subagent, 3 bots" }))).toBe(
      "See who is in the workspace | 3 sessions, 1 subagent, 3 bots",
    );
    expect(sentence(tool({ kind: "crew", verb: "list_peers", targets: [], count: 1 }))).toBe("See who is in the workspace | 1 peer");
    expect(sentence(tool({ kind: "crew", verb: "list_peers", targets: [] }))).toBe("See who is in the workspace");
    expect(sentence(crew("stop_session", { count: 2 }))).toBe("Stopped [billing-ui]");
    expect(sentence(crew("stop_session", { count: 0 }))).toBe("Stopped [billing-ui]");
    expect(sentence(crew("update_session", { note: "rename", text: "ui" }))).toBe("Renamed [billing-ui] to ui");
    expect(sentence(crew("update_session", { note: "delete", count: 0 }))).toBe("Deleted [billing-ui]");
    expect(sentence(crew("update_session", { note: "delete", count: 1 }))).toBe("Deleted [billing-ui]");
  });

  it("has a card only for an interrupt's redirect, and leaves a failed call to the generic row", () => {
    expect(controlOf(crew("interrupt_session", { text: "go on" }))?.text).toBe("go on");
    expect(controlOf(crew("read_session", { count: 3 }))?.text).toBeUndefined();
    const failed = crew("stop_session");
    failed.tool!.status = "failed";
    expect(controlOf(failed)).toBeNull();
    expect(controlOf(crew("start_sessions"))).toBeNull();
  });

  it("groups a control call that changed something into a row of its own", () => {
    expect(groupRows([crew("stop_session", { count: 0 })]).map((row) => row.kind)).toEqual(["control"]);
  });

  it("draws a waited delegate's report before what the agent did next", () => {
    const delegate: Block = {
      ...tool({ kind: "message", to: "docs", text: "check", what: "start", toId: "s3", toName: "Docs", letterId: "L9", report: "3 gaps" }),
      id: "d",
      at: 10,
    };
    const after: Block = { id: "a", role: "assistant", text: "done", at: 50 };
    const rows = groupRows([delegate, after]);
    expect(rows.map((row) => row.kind)).toEqual(["started", "report", "message"]);
  });

  it("keeps a call that only looked in the run, in the order it came", () => {
    const rows = groupRows([crew("list_peers", { count: 3 }), crew("read_session", { count: 3 })]);
    expect(rows.map((row) => row.kind)).toEqual(["activity"]);
  });
});

describe("messages", () => {
  const message = (rest: Partial<Extract<ToolDetail, { kind: "message" }>>) =>
    tool({ kind: "message", to: "docs-sweep", text: "Keep the limit", letterId: "L1", toId: "s2", toName: "docs-sweep", ...rest });

  it("says how a send went over", () => {
    expect(deliveryNote("steered")).toBe("read mid-turn");
    expect(deliveryNote("queued")).toBe("queued");
    expect(deliveryNote("started")).toBe("started a turn");
    expect(deliveryNote("answered")).toBe("answered its question");
    expect(deliveryNote("waiting")).toBe("waiting for its machine");
    expect(deliveryNote(undefined)).toBeNull();
  });

  it("says which machine a message went to, and whether it had to wait for it", () => {
    expect(sentOf(message({ machine: "Mac mini", delivery: "started" }))).toMatchObject({ machine: "Mac mini" });
    expect(sentOf(message({ machine: "Mac mini", delivery: "started" }))?.waiting).toBeUndefined();
    expect(sentOf(message({ machine: "Mac mini", delivery: "waiting" }))).toMatchObject({ machine: "Mac mini", waiting: true });
  });

  it("reads a send_message as whom, the words and the delivery; a start or a refusal is not one", () => {
    expect(sentOf(message({ delivery: "steered" }))).toEqual({
      to: { id: "s2", name: "docs-sweep" },
      text: "Keep the limit",
      letterId: "L1",
      delivery: "read mid-turn",
      handoff: false,
    });
    expect(sentOf(message({ what: "handoff" }))?.handoff).toBe(true);
    expect(sentOf(message({ what: "start" }))).toBeNull();
    expect(sentOf(message({ error: "no such session" }))).toBeNull();
  });

});

describe("exitedless", () => {
  it("drops the exit lead from a report only", () => {
    const report = { id: "r", role: "user", text: "It exited (idle for 30 minutes).\n\nfound 4", letterKind: "report" } as Block;
    expect(exitedless(report)).toBe("found 4");
    const plain = { id: "p", role: "user", text: "It exited (x).", letterKind: "message" } as Block;
    expect(exitedless(plain)).toBe("It exited (x).");
  });
});
