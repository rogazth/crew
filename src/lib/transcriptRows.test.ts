import { describe, expect, it } from "vitest";
import type { Block, TurnUsage } from "./blocks";
import { approvalBy, dmTurns, quietNarration, waitsOnConfirm, foldTurns, gapBefore, groupRows, isStepRow, reportAfter, sameRow, speaker, splitQueued, STEP_GAP, threadRows, tidyNotes, turnStart, underway, type Row } from "./transcriptRows";

const COST: TurnUsage = { costUsd: 0.02 };

let next = 0;
function block(role: Block["role"], text: string, extra: Partial<Block> = {}): Block {
  next += 1;
  return { id: `b${next}`, role, text, ...extra };
}

const kinds = (rows: Row[]) => rows.map((row) => row.kind);

describe("groupRows", () => {
  it("shows a hidden duplicate of an error once, under the note that kept its cost", () => {
    const text = "Failed to authenticate: OAuth session expired and could not be refreshed";
    const rows = groupRows([
      block("user", "hi"),
      block("assistant", text, { hidden: true }),
      block("system", text, { usage: { durationMs: 1000 } }),
    ]);
    expect(rows.map((row) => (row.kind === "message" ? row.block.role : row.kind))).toEqual(["user", "system", "footer"]);
    expect(rows.filter((row) => row.kind === "message").map((row) => (row.kind === "message" ? row.block.text : ""))).toEqual([
      "hi",
      text,
    ]);
  });

  it("collapses everything the agent did into one group", () => {
    const rows = groupRows([
      block("user", "fix it"),
      block("reasoning", "thinking"),
      block("tool", "npm test"),
      block("tool", "npm run lint"),
      block("assistant", "green"),
    ]);
    expect(kinds(rows)).toEqual(["message", "activity", "message"]);
    expect((rows[1] as { blocks: Block[] }).blocks).toHaveLength(3);
  });

  it("draws a native subagent's report where it landed, not under the call that started it", () => {
    const subagent = (call: string, at: number, report: string, ended: number) =>
      block("tool", "Started a subagent", {
        at,
        tool: {
          callId: call,
          name: "Task",
          title: report,
          status: "completed",
          detail: {
            kind: "agent",
            description: report,
            output: report,
            steps: [{ id: `${call}-step`, role: "assistant", text: report, at: ended }],
          },
        },
      });
    const rows = groupRows([
      subagent("a", 1000, "alpha", 1500),
      subagent("b", 1010, "beta", 1600),
      subagent("c", 1020, "gamma", 1700),
      block("assistant", "all three are back", { at: 2000 }),
    ]);
    const order = rows.map((row) =>
      row.kind === "report" ? `report:${row.block.tool?.callId}` : row.kind === "subagent" ? `start:${row.block.tool?.callId}` : row.kind,
    );
    expect(order).toEqual(["start:a", "start:b", "start:c", "report:a", "report:b", "report:c", "message"]);
  });

  it("starts a new group after the agent speaks", () => {
    const rows = groupRows([
      block("tool", "npm test"),
      block("assistant", "one failed"),
      block("tool", "npm test -- -u"),
    ]);
    expect(kinds(rows)).toEqual(["activity", "message", "activity"]);
  });

  it("leaves out a hidden turn and an empty reply that is still streaming", () => {
    const rows = groupRows([
      block("user", "[routine] due", { hidden: true }),
      block("assistant", "", { streaming: true }),
      block("assistant", "done"),
    ]);
    expect(kinds(rows)).toEqual(["message"]);
    expect((rows[0] as { block: Block }).block.text).toBe("done");
  });

  // A bot that answered `NO_REPLY` left its reply hidden, and the cost on the step before: the turn is
  // its steps and one footer, and no line of its own.
  it("draws a quiet turn with no message row and the footer under the step before", () => {
    const rows = groupRows([
      block("user", "any news?", { hidden: true }),
      block("tool", "git status", { usage: COST }),
      block("assistant", "NO_REPLY", { hidden: true }),
    ]);
    expect(kinds(rows)).toEqual(["activity", "footer"]);
    expect((rows[1] as { usage: TurnUsage }).usage).toEqual(COST);
    const alone = groupRows([block("user", "any news?", { hidden: true }), block("assistant", "NO_REPLY", { hidden: true, usage: COST })]);
    expect(kinds(alone)).toEqual([]);
  });

  // A quiet reply gave its cost to the step before: when that step is a subagent's call or a background
  // one, the footer is still drawn.
  it("keeps the cost a quiet reply passed to a subagent call or a background one", () => {
    const agent: Block = {
      ...block("tool", "Find it", { usage: COST }),
      tool: { callId: "a1", name: "Agent", title: "Find it", status: "completed", detail: { kind: "agent", description: "Find it", agentType: "Explore", prompt: "p" } },
    };
    expect(kinds(groupRows([block("user", "go"), agent, block("assistant", "NO_REPLY", { hidden: true })]))).toEqual(["message", "subagent", "footer"]);
    const sh: Block = {
      ...block("tool", "npm run dev", { usage: COST }),
      tool: { callId: "b1", name: "Bash", title: "npm run dev", status: "completed", detail: { kind: "command", command: "npm run dev" } },
    };
    expect(kinds(groupRows([block("user", "go"), sh, block("assistant", "NO_REPLY", { hidden: true })], new Set(["b1"])))).toEqual(["message", "background", "footer"]);
  });

  it("breaks the day only when the day changes", () => {
    const at = new Date(2026, 8, 17, 9, 0).getTime();
    const rows = groupRows([
      block("user", "morning", { at }),
      block("assistant", "hi", { at: at + 1000 }),
      block("user", "still there?", { at: at + 3 * 3600e3 }),
      block("user", "next day", { at: new Date(2026, 8, 18, 8, 0).getTime() }),
    ]);
    expect(kinds(rows)).toEqual(["date", "message", "message", "message", "date", "message"]);
  });

  it("does not break the day for a reply that came back late", () => {
    const at = Date.parse("2026-09-17T09:00:00Z");
    const rows = groupRows([
      block("user", "run the suite", { at }),
      block("assistant", "green", { at: at + 45 * 60_000 }),
    ]);
    expect(kinds(rows)).toEqual(["date", "message", "message"]);
  });
});

describe("the cost of a turn", () => {
  it("is a row under the reply that ended it", () => {
    const rows = groupRows([block("assistant", "green", { usage: COST })]);
    expect(kinds(rows)).toEqual(["message", "footer"]);
  });

  // The window holds the newest blocks, so a turn that ended on its fortieth
  // tool call has no reply in view to hang the cost on.
  it("is a row under the group when the turn ended on a tool call", () => {
    const rows = groupRows([
      block("tool", "npm test"),
      block("tool", "npm run lint", { usage: COST }),
    ]);
    expect(kinds(rows)).toEqual(["activity", "footer"]);
    expect((rows[1] as { usage: TurnUsage }).usage).toEqual(COST);
  });

  it("stays out of the group it belongs to, so the phase can fold", () => {
    const rows = groupRows([block("tool", "npm test", { usage: COST })]);
    const group = rows[0] as { kind: string; blocks: Block[] };
    expect(group.kind).toBe("activity");
    expect(group.blocks).toHaveLength(1);
    expect(rows[1]?.kind).toBe("footer");
  });

  it("waits for the reply to settle before it says anything", () => {
    const rows = groupRows([block("assistant", "green", { usage: COST, streaming: true })]);
    expect(kinds(rows)).toEqual(["message"]);
  });
});

describe("spacing", () => {
  it("hugs the footer to what it is about", () => {
    const reply: Row = { kind: "message", block: block("assistant", "green") };
    const footer: Row = { kind: "footer", id: "f", usage: COST };
    expect(gapBefore(reply, footer)).toBe("mt-2");
  });

  it("opens a gap when the speaker changes and keeps it tight when it does not", () => {
    const mine: Row = { kind: "message", block: block("user", "hi") };
    const theirs: Row = { kind: "message", block: block("assistant", "hello") };
    expect(gapBefore(mine, theirs)).toBe("mt-7");
    expect(gapBefore(theirs, theirs)).toBe("mt-2.5");
  });

  it("spaces a run of beats evenly, starts and reports alike", () => {
    const started = { kind: "started", block: block("tool", "") } as Row;
    const report = { kind: "report", block: block("user", "") } as Row;
    const subagent = { kind: "subagent", block: block("tool", "") } as Row;
    expect(gapBefore(subagent, started)).toBe("mt-2.5");
    expect(gapBefore(started, report)).toBe("mt-2.5");
    expect(gapBefore(report, report)).toBe("mt-2.5");
  });

  it("puts one rule between steps, whichever kind each is", () => {
    const run: Row = { kind: "activity", id: "a", blocks: [] };
    const background = { kind: "background", block: block("tool", "") } as Row;
    const refused = { kind: "refused", block: block("tool", "") } as Row;
    const control = { kind: "control", block: block("tool", "") } as Row;
    for (const [a, b] of [[run, run], [run, background], [background, refused], [refused, control], [control, run]] as const) {
      expect(gapBefore(a, b)).toBe(STEP_GAP);
    }
    expect(STEP_GAP).toBe("mt-2");
    expect(isStepRow({ kind: "message", block: block("assistant", "ok") })).toBe(false);
  });

  it("gives a note its own room on both sides", () => {
    const note: Row = { kind: "message", block: block("system", "Stopped") };
    const reply: Row = { kind: "message", block: block("assistant", "ok") };
    expect(gapBefore(reply, note)).toBe("mt-4");
    expect(gapBefore(note, reply)).toBe("mt-4");
  });

  it("does not count a bot's letter as you talking", () => {
    const letter: Row = {
      kind: "message",
      block: { ...block("user", "ping"), fromBot: { id: "a1", name: "Crew" } },
    };
    expect(speaker(letter)).toBe("meta");
  });

  it("counts a group and a footer as the agent talking", () => {
    expect(speaker({ kind: "activity", id: "a", blocks: [] })).toBe("agent");
    expect(speaker({ kind: "footer", id: "f", usage: COST })).toBe("agent");
    expect(speaker({ kind: "date", id: "d", at: 0 })).toBe("meta");
  });
});

describe("footer", () => {
  it("carries the reply's text onto its footer for copying", () => {
    const rows = groupRows([block("assistant", "the answer", { usage: COST })]);
    expect(rows[1]).toMatchObject({ kind: "footer", text: "the answer" });
  });
});

describe("threadRows", () => {
  const tool = (id: string, status = "completed") => block("tool", id, { tool: { callId: id, name: "Bash", title: id, status: status as "completed" } });
  const letter = (id: string, text: string, at: number) => block("user", text, { at, letterId: id, letterKind: "message", fromBot: { id: "lead", name: "Lead" } });
  const answer = (text: string, at: number) => block("assistant", text, { at, usage: { durationMs: 1 } });

  it("keeps who said what as the spine, with the work between as one line", () => {
    const rows = threadRows(groupRows([letter("L1", "go", 1), tool("t1"), block("assistant", "looking", { at: 2 }), tool("t2"), answer("done", 3)]), false);
    expect(kinds(rows)).toEqual(["date", "letter", "fold", "message"]);
    expect((rows[3] as Extract<Row, { kind: "message" }>).answer).toBe("report");
    expect(kinds((rows[2] as Extract<Row, { kind: "fold" }>).rows)).toEqual(["activity", "message", "activity"]);
  });

  it("calls what ends a turn the user started a reply, and has no footer for it", () => {
    const rows = threadRows(groupRows([block("user", "hi", { at: 1 }), answer("hello", 2)]), false);
    expect(kinds(rows)).toEqual(["date", "message", "message"]);
    expect((rows[2] as Extract<Row, { kind: "message" }>).answer).toBe("reply");
  });

  it("never folds what waits on someone", () => {
    const ask = block("question", "Which?", { at: 2 });
    const rows = threadRows(groupRows([letter("L1", "go", 1), tool("t1"), ask, tool("t2")]), false);
    expect(kinds(rows)).toEqual(["date", "letter", "fold", "activity", "fold"]);
    expect((rows[3] as Extract<Row, { kind: "activity" }>).blocks).toEqual([ask]);
  });

  it("leaves the work going on now open", () => {
    const rows = threadRows(groupRows([letter("L1", "go", 1), tool("t1"), block("assistant", "looking", { at: 2 })]), true);
    expect(kinds(rows)).toEqual(["date", "letter", "activity", "message"]);
    expect((rows[3] as Extract<Row, { kind: "message" }>).answer).toBeUndefined();
  });

  it("reads the work as failed only when all of it failed", () => {
    const some = threadRows(groupRows([letter("L1", "go", 1), tool("t1", "failed"), tool("t2"), answer("done", 3)]), false);
    const all = threadRows(groupRows([letter("L1", "go", 1), tool("t1", "failed"), answer("done", 3)]), false);
    expect((some[2] as Extract<Row, { kind: "fold" }>).failed).toBe(false);
    expect((all[2] as Extract<Row, { kind: "fold" }>).failed).toBe(true);
  });
});

describe("foldTurns", () => {
  it("folds a one-off approval with its call, and keeps one that outlasts it as a card", () => {
    const rows = foldTurns(
      groupRows([
        block("user", "tidy up", { at: 1_000 }),
        block("tool", "Edit a.rs", {
          tool: { callId: "e1", name: "Edit", title: "Edit a.rs", status: "completed" },
          approval: { requestId: 1, name: "Edit", input: { file_path: "/a.rs" }, decided: "allow" },
        }),
        block("tool", "rm -rf dist", {
          tool: { callId: "e2", name: "Bash", title: "rm -rf dist", status: "completed" },
          approval: { requestId: 2, name: "Bash", input: { command: "rm -rf dist" }, decided: "deny" },
        }),
        block("tool", "npm test", {
          tool: { callId: "e3", name: "Bash", title: "npm test", status: "completed" },
          approval: { requestId: 3, name: "Bash", input: { command: "npm test" }, decided: "always" },
        }),
        block("tool", "ls", { tool: { callId: "e4", name: "Bash", title: "ls", status: "completed" } }),
        block("assistant", "done", { at: 5_000, usage: { durationMs: 4_000 } }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "decision", "message", "footer"]);
  });

  // A session of the user's that a letter woke and that had nothing for the user (`NO_REPLY`): no answer, no line under
  // one. What it wrote on the way folds with its work, and its letters stay in sight.
  it("gives a quiet turn no answer: its narration folds with the work, its letters stay out", () => {
    const send = (id: string, to: string) =>
      block("tool", "", { id, tool: { callId: id, name: "send_message", title: "send_message", status: "completed", detail: { kind: "message", to, toId: to, toName: to, text: "go", what: "message", letterId: `L-${id}` } } });
    const blocks = [
      block("user", "<message>done</message>", { id: "in", at: 1_000, fromBot: { id: "a", name: "A" }, letterId: "L-in" }),
      block("assistant", "A answered, writing to B and C.", { id: "said", at: 1_500 }),
      block("tool", "ls", { id: "ls", tool: { callId: "ls", name: "Bash", title: "ls", status: "completed" } }),
      send("s-b", "b"),
      send("s-c", "c"),
      block("assistant", "NO_REPLY", { id: "quiet", at: 3_000, hidden: true, usage: { durationMs: 2_000 } }),
    ];
    const rows = foldTurns(groupRows(blocks), false, quietNarration(blocks));
    expect(kinds(rows)).toEqual(["date", "letter", "fold", "letter", "letter"]);
    const fold = rows.find((row) => row.kind === "fold") as Extract<Row, { kind: "fold" }>;
    expect(fold.rows.some((row) => row.kind === "message" && row.block.id === "said")).toBe(true);
    // The same turn ending in words keeps them as its answer.
    const said = blocks.slice(0, -1).concat(block("assistant", "B and C have it.", { id: "reply", at: 3_000 }));
    expect(kinds(foldTurns(groupRows(said), false, quietNarration(said))).at(-2)).toBe("message");
  });

  it("keeps a decided plan and an answered question out of the fold, as cards", () => {
    const rows = foldTurns(
      groupRows([
        block("user", "clean up", { at: 1_000 }),
        block("tool", "Read a.rs", { tool: { callId: "c1", name: "Read", title: "Read a.rs", status: "completed" } }),
        block("approval", "Plan", { approval: { requestId: 1, name: "ExitPlanMode", input: { plan: "1. Do it." }, decided: "allow" } }),
        block("tool", "ls", { tool: { callId: "c3", name: "Bash", title: "ls", status: "completed" } }),
        block("question", "Name", {
          question: { requestId: 2, questions: [{ question: "Which?", header: "Name", multiSelect: false, options: [] }], answers: { "Which?": "crew" } },
        }),
        block("tool", "ls -a", { tool: { callId: "c4", name: "Bash", title: "ls -a", status: "completed" } }),
        block("assistant", "done", { at: 5_000, usage: { durationMs: 4_000 } }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "decision", "decision", "message", "footer"]);
  });

  const turn = () => [
    block("user", "fix it", { at: 1_000 }),
    block("tool", "npm test", { tool: { callId: "c1", name: "Bash", title: "npm test", status: "completed" } }),
    block("assistant", "one failed, fixing", { at: 2_000 }),
    block("tool", "edit", { tool: { callId: "c2", name: "Edit", title: "edit", status: "failed" } }),
    block("assistant", "green", { at: 61_000, usage: { durationMs: 60_000 } }),
  ];

  it("folds a settled turn's work behind one line and leaves the answer under the question", () => {
    const rows = foldTurns(groupRows(turn()), false);
    expect(kinds(rows)).toEqual(["date", "message", "fold", "message", "footer"]);
    const fold = rows[2] as Extract<Row, { kind: "fold" }>;
    expect(kinds(fold.rows)).toEqual(["activity", "message", "activity"]);
    expect(fold.durationMs).toBe(60_000);
    expect(fold.failed).toBe(false);
    expect((rows[4] as Extract<Row, { kind: "footer" }>).folded).toBe(true);
  });

  it("leaves output the agent wrote on the way in sight, and folds the work on either side of it", () => {
    const call = (id: string) => block("tool", id, { tool: { callId: id, name: "Bash", title: id, status: "completed" } });
    const rows = foldTurns(
      groupRows([
        block("user", "show me", { at: 1_000 }),
        call("c1"),
        block("assistant", "checking", { at: 1_500 }),
        call("c2"),
        block("assistant", "## Blocks\n\n- one\n- two", { at: 2_000 }),
        call("c3"),
        block("assistant", "next", { at: 2_500 }),
        call("c4"),
        block("assistant", "done", { at: 9_000, usage: { durationMs: 8_000 } }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "message", "fold", "message", "footer"]);
    expect((rows[2] as Extract<Row, { kind: "fold" }>).durationMs).toBe(1_000);
    expect((rows[3] as Extract<Row, { kind: "message" }>).block.text).toContain("## Blocks");
    expect((rows[4] as Extract<Row, { kind: "fold" }>).durationMs).toBe(7_000);
    expect((rows[6] as Extract<Row, { kind: "footer" }>).folded).toBeUndefined();
  });

  it("reads a run as failed only when every tool in it failed", () => {
    const failing = (id: string) => block("tool", id, { tool: { callId: id, name: "Bash", title: id, status: "failed" } });
    const rows = foldTurns(groupRows([block("user", "fix it", { at: 1_000 }), failing("c1"), block("assistant", "trying again", { at: 2_000 }), failing("c2"), block("assistant", "gave up", { at: 3_000, usage: { durationMs: 2_000 } })]), false);
    expect((rows.find((row) => row.kind === "fold") as Extract<Row, { kind: "fold" }>).failed).toBe(true);
  });

  it("leaves the turn the agent is still working on alone", () => {
    // Running, it has no footer yet: that closes it.
    const blocks = turn();
    blocks[4] = block("assistant", "green", { streaming: true });
    const rows = foldTurns(groupRows(blocks), true);
    expect(rows.some((row) => row.kind === "fold")).toBe(false);
  });

  it("does not fold work that is already one line", () => {
    const rows = foldTurns(
      groupRows([block("user", "run it"), block("tool", "npm test"), block("assistant", "green")]),
      false,
    );
    expect(kinds(rows)).toEqual(["message", "activity", "message", "footer"]);
  });

  it("gives every finished answer its footer, usage or not, and the running one none yet", () => {
    const blocks = [
      block("user", "one", { at: 1_000 }),
      block("assistant", "first", { at: 2_000 }),
      block("user", "two", { at: 3_000 }),
      block("assistant", "second", { at: 4_000 }),
    ];
    const done = foldTurns(groupRows(blocks), false);
    expect(kinds(done)).toEqual(["date", "message", "message", "footer", "message", "message", "footer"]);
    expect(done[3]).toMatchObject({ kind: "footer", at: 2_000, text: "first" });
    expect(kinds(foldTurns(groupRows(blocks), true))).toEqual(["date", "message", "message", "footer", "message", "message"]);
  });

  it("does not fold a turn that never answered", () => {
    const rows = foldTurns(
      groupRows([block("user", "run it"), block("tool", "a"), block("assistant", "hm"), block("tool", "b")]),
      false,
    );
    expect(rows.some((row) => row.kind === "fold")).toBe(false);
  });

  it("times a turn from its question to its answer when the provider did not", () => {
    const blocks = turn();
    blocks[4] = block("assistant", "green", { at: 31_000 });
    const fold = foldTurns(groupRows(blocks), false).find((row) => row.kind === "fold") as Extract<Row, { kind: "fold" }>;
    expect(fold.durationMs).toBe(30_000);
  });

  it("folds every finished turn but the live one", () => {
    const blocks = [...turn(), ...turn()];
    blocks[blocks.length - 1] = block("assistant", "still going", { streaming: true });
    const rows = foldTurns(groupRows(blocks), true);
    expect(rows.filter((row) => row.kind === "fold")).toHaveLength(1);
  });
});

// The agent sends work to the background and ends its turn; each report wakes
// it into a turn the CLI starts by itself, with no question above it.
describe("foldTurns with turns the agent was woken into", () => {
  const tool = (name: string) =>
    block("tool", name, { tool: { callId: `c-${name}`, name: "Bash", title: name, status: "completed" } });
  const work = (reply: string, durationMs: number) => [
    tool(`${reply} 1`),
    block("assistant", `${reply}: looking`),
    tool(`${reply} 2`),
    block("assistant", reply, { usage: { durationMs } }),
  ];
  const conversation = () => [
    block("user", "plan it", { at: 1_000 }),
    ...work("sent two agents", 10_000),
    block("system", 'Agent "Backend" finished'),
    ...work("the backend says", 20_000),
    block("system", 'Agent "UI" finished'),
    ...work("the UI says", 30_000),
  ];
  const folds = (rows: Row[]) => rows.filter((row): row is Extract<Row, { kind: "fold" }> => row.kind === "fold");
  const said = (rows: Row[]) =>
    rows.flatMap((row) => (row.kind === "message" ? [`${row.block.role}: ${row.block.text}`] : []));

  // What woke the agent is no longer drawn; each reply still stays out of the folds.
  it("leaves every reply out of the folds", () => {
    const rows = foldTurns(groupRows(conversation()), false);
    expect(kinds(rows)).toEqual([
      "date", "message", "fold", "message", "footer",
      "fold", "message", "footer",
      "fold", "message", "footer",
    ]);
    expect(said(rows)).toEqual([
      "user: plan it",
      "assistant: sent two agents",
      "assistant: the backend says",
      "assistant: the UI says",
    ]);
  });

  it("says how long each turn worked, from its own footer", () => {
    const rows = foldTurns(groupRows(conversation()), false);
    expect(folds(rows).map((fold) => fold.durationMs)).toEqual([10_000, 20_000, 30_000]);
  });

  it("keeps the replies in sight between wakes and while the next one runs", () => {
    const quiet = foldTurns(groupRows(conversation()), true);
    expect(folds(quiet)).toHaveLength(3);
    const running = foldTurns(
      groupRows([...conversation(), block("system", "Command finished"), tool("npm test")]),
      true,
    );
    expect(folds(running)).toHaveLength(3);
    expect(said(running)).toContain("assistant: the backend says");
    expect(kinds(running).slice(-2)).toEqual(["message", "activity"]);
  });

  it("does not fold a reply into the turn before when nothing says what woke it", () => {
    const blocks = conversation().filter((b) => b.role !== "system");
    const rows = foldTurns(groupRows(blocks), false);
    expect(folds(rows).map((fold) => fold.durationMs)).toEqual([10_000, 20_000, 30_000]);
    expect(said(rows)).toEqual([
      "user: plan it",
      "assistant: sent two agents",
      "assistant: the backend says",
      "assistant: the UI says",
    ]);
  });

  it("closes a turn a subagent's report woke and the one that sent it with one line, the reply between kept", () => {
    const agent = block("tool", "Explore", {
      at: 1_100,
      tool: {
        callId: "ag",
        name: "Agent",
        title: "Explore",
        status: "completed",
        detail: { kind: "agent", description: "Explore", output: "found it", steps: [{ id: "ag-step", role: "assistant", text: "found it", at: 2_500 }] },
      },
    });
    const rows = foldTurns(
      groupRows([
        block("user", "look around", { at: 1_000 }),
        agent,
        block("assistant", "sent it, I'll tell you", { at: 1_200, usage: COST }),
        block("assistant", "it found it", { at: 3_000, usage: COST }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "subagent", "message", "report", "message", "footer"]);
    expect(said(rows)).toEqual(["user: look around", "assistant: sent it, I'll tell you", "assistant: it found it"]);
  });

  it("still starts a turn at a bot's letter", () => {
    const letter = block("user", "report: done", { fromBot: { id: "b1", name: "Scout" } });
    const rows = foldTurns(groupRows([...work("first", 1_000), letter, ...work("second", 2_000)]), false);
    expect(said(rows)).toEqual(["assistant: first", "user: report: done", "assistant: second"]);
    expect(folds(rows)).toHaveLength(2);
  });

  it("keeps a turn that ended on a tool call apart from the next one's work", () => {
    const rows = groupRows([tool("a"), { ...tool("b"), usage: COST }, tool("c"), block("assistant", "done")]);
    expect(kinds(rows)).toEqual(["activity", "footer", "activity", "message"]);
  });
});

describe("letters in the transcript", () => {
  const letterCall = (letterId: string, extra: Partial<Block> = {}) =>
    block("tool", "send_message", {
      tool: {
        callId: `c-${letterId}`,
        name: "send_message",
        title: "send_message",
        status: "completed",
        detail: { kind: "message", to: "auth", text: "go", letterId, toId: "auth", toName: "Auth refactor" },
      },
      ...extra,
    });
  const refused = () =>
    block("tool", "send_message", {
      tool: {
        callId: "c-no",
        name: "send_message",
        title: "send_message",
        status: "failed",
        detail: { kind: "message", to: "lead", text: "hi me", error: "You cannot message yourself." },
      },
    });

  it("takes a sent letter out of the group around it, and a refused send too", () => {
    const rows = groupRows([block("tool", "npm test"), letterCall("L1"), refused(), block("tool", "npm run lint")]);
    expect(kinds(rows)).toEqual(["activity", "letter", "refused", "activity"]);
  });

  it("marks a letter once: the start's note shares the call's id", () => {
    const rows = groupRows([
      letterCall("L1"),
      block("system", "Started session Auth refactor (auth)", { letterId: "L1" }),
      block("system", "You wrote to Auth refactor", { letterId: "L2" }),
    ]);
    expect(kinds(rows)).toEqual(["letter", "letter"]);
    expect((rows[1] as { block: Block }).block.letterId).toBe("L2");
  });

  it("draws a received letter as a checkpoint that opens its turn", () => {
    const report = block("user", "the report of the session", { letterId: "L3", fromBot: { id: "auth", name: "Auth refactor", kind: "session" } });
    const rows = groupRows([report, block("assistant", "noted")]);
    expect(kinds(rows)).toEqual(["letter", "message"]);
    expect(speaker(rows[0]!)).toBe("meta");
  });

  it("leaves checkpoints out of the fold, under it, where a folded turn cannot hide them", () => {
    const rows = foldTurns(
      groupRows([
        block("user", "split the work", { at: 1_000 }),
        block("tool", "read plan"),
        letterCall("L1"),
        block("tool", "npm test"),
        refused(),
        block("assistant", "both started", { at: 9_000, usage: { durationMs: 8_000 } }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "letter", "refused", "message", "footer"]);
    expect(kinds((rows[2] as Extract<Row, { kind: "fold" }>).rows)).toEqual(["activity", "activity"]);
  });

  it("does not fold a turn whose work was only letters", () => {
    const rows = foldTurns(
      groupRows([block("user", "tell them"), block("tool", "read"), letterCall("L1"), block("assistant", "told")]),
      false,
    );
    expect(kinds(rows)).toEqual(["message", "activity", "letter", "message", "footer"]);
  });

  it("groups what waits for the next turn and sets it apart at the foot", () => {
    const rows = groupRows([
      block("user", "go"),
      block("assistant", "on it"),
      block("user", "and this", { streaming: true }),
      block("user", "report", { streaming: true, letterId: "L9", fromBot: { id: "auth", name: "Auth refactor" } }),
    ]);
    expect(kinds(rows)).toEqual(["message", "message", "queued"]);
    const { rows: rest, queued } = splitQueued(rows);
    expect(kinds(rest)).toEqual(["message", "message"]);
    expect(queued.map((b) => b.text)).toEqual(["and this", "report"]);
    expect(splitQueued(rest).queued).toEqual([]);
  });
});

describe("background markers in the transcript", () => {
  const bash = (callId: string) =>
    block("tool", "sleep 120", {
      tool: { callId, name: "Bash", title: "sleep 120", status: "completed" },
    });

  it("draws the call that sent a command to the background as a marker of its own", () => {
    const rows = groupRows([block("tool", "npm test"), bash("toolu_bg"), bash("toolu_fg")], new Set(["toolu_bg"]));
    expect(kinds(rows)).toEqual(["activity", "background", "activity"]);
    expect(speaker(rows[1]!)).toBe("meta");
    // Without a list, it is the tool row it always was.
    expect(kinds(groupRows([block("tool", "npm test"), bash("toolu_bg")]))).toEqual(["activity"]);
  });

  it("keeps the marker out of a folded turn", () => {
    const rows = foldTurns(
      groupRows(
        [
          block("user", "start the server", { at: 1_000 }),
          block("tool", "read config"),
          bash("toolu_bg"),
          block("tool", "curl localhost"),
          block("assistant", "it runs", { at: 9_000, usage: { durationMs: 8_000 } }),
        ],
        new Set(["toolu_bg"]),
      ),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "background", "message", "footer"]);
  });
});

describe("files the agent sent", () => {
  const shot = { name: "shot.png", path: "/tmp/shot.png", kind: "image" as const };
  const sent = (files = [shot]) =>
    block("tool", "Before and after", {
      tool: { callId: `f${next}`, name: "SendUserFile", title: "Before and after", status: "completed" },
      ...(files.length > 0 ? { files } : {}),
    });

  it("stand out of the group around them, as the agent's", () => {
    const rows = groupRows([block("tool", "npm run build"), sent(), block("tool", "npm test")]);
    expect(kinds(rows)).toEqual(["activity", "shared", "activity"]);
    expect(speaker(rows[1]!)).toBe("agent");
  });

  it("stay a step until there are files to show", () => {
    expect(kinds(groupRows([block("tool", "npm run build"), sent([])]))).toEqual(["activity"]);
  });

  it("stay out of the fold of a settled turn", () => {
    const rows = foldTurns(
      groupRows([
        block("user", "fix it"),
        block("tool", "npm test"),
        block("assistant", "looking"),
        sent(),
        block("tool", "npm run lint"),
        block("assistant", "done", { usage: COST }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["message", "fold", "shared", "message", "footer"]);
  });
});

const MIN = 60_000;
const at = (role: Block["role"], text: string, time: number, extra: Partial<Block> = {}): Block => ({
  id: `${role}:${time}`,
  role,
  text,
  at: time,
  ...extra,
});
/** A message sent and not in the transcript yet. */
const waiting = (text: string, time: number): Block => at("user", text, time, { id: `queued:${time}`, streaming: true });
/** A reply that closes its turn: the block its footer hangs on. */
const ended = (time: number): Block => at("assistant", "done", time, { usage: COST });

describe("turnStart", () => {
  it("dates the turn from the transcript's newest user turn, not from a stale queued bubble", () => {
    const blocks = [at("user", "first", 0), ended(5 * MIN), at("user", "short one", 20 * MIN), waiting("<pasted>", 0)];
    expect(turnStart(blocks)).toBe(20 * MIN);
  });

  it("takes a queued message's send time only while the transcript has no newer user turn", () => {
    expect(turnStart([at("user", "first", 0), ended(5 * MIN), waiting("next", 6 * MIN)])).toBe(6 * MIN);
    // Sent while a turn ran: that turn's own start stands.
    expect(turnStart([at("user", "first", 0), waiting("next", 2 * MIN)])).toBe(0);
  });

  it("counts a turn the agent started by itself from the end of the last one", () => {
    expect(turnStart([at("user", "go", 0), ended(5 * MIN)])).toBe(5 * MIN);
    expect(turnStart([])).toBeUndefined();
  });
});

describe("underway", () => {
  it("is the message the agent is working on before the transcript has the turn", () => {
    const blocks = [waiting("the odyssey", 8_000)];
    expect(underway(blocks, true)?.id).toBe("queued:8000");
    expect(underway(blocks, false)).toBeUndefined();
  });

  it("leaves a follow-up queued while a turn already in the transcript is running", () => {
    expect(underway([at("user", "first", 1_000), waiting("and this", 5_000)], true)).toBeUndefined();
  });

  it("takes the earliest send and leaves a later one waiting", () => {
    const blocks = [at("user", "done", 0), ended(5_000), waiting("go", 8_000), waiting("also", 9_000)];
    expect(underway(blocks, true)?.id).toBe("queued:8000");
  });

  it("never takes a steer for the turn's prompt: the turn was running before it", () => {
    const steer = at("user", "and this", 8_000, { id: "steering-l1", streaming: true });
    const blocks = [at("user", "done", 0), ended(5_000), steer];
    expect(underway(blocks, true)).toBeUndefined();
    expect(turnStart(blocks)).toBe(5_000);
  });

  it("never takes a letter still in the box for the turn's prompt: it waits for the next turn", () => {
    const letter = at("user", "for later", 8_000, { id: "queued-l1", streaming: true });
    const blocks = [at("user", "done", 0), ended(5_000), letter];
    expect(underway(blocks, true)).toBeUndefined();
    expect(turnStart(blocks)).toBe(5_000);
  });
});

describe("reportAfter", () => {
  const call = block("tool", "Agent");
  const start: Row = { kind: "subagent", block: call };
  const report: Row = { kind: "report", block: { ...call, id: `${call.id}:report` } };

  it("pairs a start with the report of the same call right after it", () => {
    expect(reportAfter(start, report)).toBe(report.block);
  });

  it("leaves a report of another agent, or a start with nothing after it, apart", () => {
    const other: Row = { kind: "report", block: { ...call, id: "elsewhere:report" } };
    expect(reportAfter(start, other)).toBeUndefined();
    expect(reportAfter(start, undefined)).toBeUndefined();
    expect(reportAfter({ kind: "message", block: call }, report)).toBeUndefined();
  });
});

// The notes the transcript drops or moves onto an approval.
describe("tidyNotes", () => {
  const note = (id: string, text: string, extra: Partial<Block> = {}): Block => ({ id, role: "system", text, ...extra });
  const approval = (id: string, title: string, decided?: "allow" | "deny"): Block => ({
    id,
    role: "approval",
    text: title,
    approval: { requestId: 1, name: "Bash", ...(decided ? { decided } : {}) },
  });

  it("moves who decided onto the approval with that very title", () => {
    const out = tidyNotes([approval("a", "rm -rf dist", "allow"), note("n", "Conductor allowed: rm -rf dist")]);
    expect(out.map((b) => b.id)).toEqual(["a"]);
    expect(approvalBy(out[0]!)).toMatchObject({ by: "Conductor", verb: "allowed" });
  });

  it("leaves a note alone when no approval has its title", () => {
    const rule = 'Rule added: "Force pushes are denied: ask first"';
    const out = tidyNotes([approval("a", "git push", "allow"), note("r", rule), note("e", "ssh: Permission denied: publickey")]);
    expect(out.map((b) => b.text)).toEqual(["git push", rule, "ssh: Permission denied: publickey"]);
    expect(approvalBy(out[0]!).by).toBeUndefined();
  });

  it("puts a pass-on and its reason on the open approval only", () => {
    const out = tidyNotes([
      approval("done", "rm -rf node_modules", "allow"),
      approval("open", "rm -rf node_modules"),
      note("n", "Conductor asked the user: rm -rf node_modules. It frees 2 GB."),
    ]);
    expect(out.map((b) => b.id)).toEqual(["done", "open"]);
    expect(approvalBy(out[0]!).passedBy).toBeUndefined();
    expect(approvalBy(out[1]!)).toMatchObject({ passedBy: "Conductor", passedWhy: "It frees 2 GB." });
  });

  it("says what a line is for from its kind: quiet goes, note and error stay, whatever the words", () => {
    const out = tidyNotes([
      note("q", "Routine: Standup", { kind: "quiet" }),
      note("n", "Routine: Standup", { kind: "note" }),
      note("e", "Turn ended", { kind: "error" }),
      note("old", "Turn ended"),
      note("compact", "Compacted the conversation.", { kind: "note" }),
    ]);
    expect(out.map((b) => b.id)).toEqual(["n", "e", "compact"]);
    // Untouched: a typed line is not told by its words.
    expect(out.find((b) => b.id === "compact")!.text).toBe("Compacted the conversation.");
  });

  it("drops a routine's line saved before it carried a kind, in the old format and the new", () => {
    const out = tidyNotes([note("old", "Routine \u00b7 Standup"), note("new", "Routine: Standup set up by Conductor")]);
    expect(out).toEqual([]);
  });

  it("still moves a quiet line onto its approval, and gives its usage to the block before when it goes", () => {
    const out = tidyNotes([approval("a", "rm -rf dist", "allow"), note("n", "Conductor allowed: rm -rf dist", { kind: "quiet" })]);
    expect(out.map((b) => b.id)).toEqual(["a"]);
    expect(approvalBy(out[0]!)).toMatchObject({ by: "Conductor", verb: "allowed" });
    const usage = { durationMs: 1000 };
    const gone = tidyNotes([{ id: "r", role: "assistant", text: "done" }, note("s", "anything", { kind: "quiet", usage })]);
    expect(gone).toHaveLength(1);
    expect(gone[0]!.usage).toEqual(usage);
  });

  it("keeps the turn's usage when the note that carried it goes", () => {
    const usage = { durationMs: 1000 };
    const out = tidyNotes([{ id: "r", role: "assistant", text: "done" }, note("s", "Stopped", { usage })]);
    expect(out).toHaveLength(1);
    expect(out[0]!.usage).toEqual(usage);
  });
});

describe("sameRow", () => {
  const turn = (answer: string) => [
    block("user", "go", { at: 1000 }),
    block("tool", "ls", { tool: { callId: "c1", name: "Bash", title: "ls", status: "completed" }, at: 2000 }),
    block("assistant", "Now the file.", { at: 2500 }),
    block("tool", "cat", { tool: { callId: "c2", name: "Bash", title: "cat", status: "completed" }, at: 3000 }),
    block("assistant", answer, { at: 4000, usage: { durationMs: 3000 } }),
  ];

  it("sees a regrouping of the same blocks as the same rows, folds included", () => {
    const blocks = turn("done");
    const first = foldTurns(groupRows(blocks), false);
    const second = foldTurns(groupRows(blocks), false);
    expect(first.some((row) => row.kind === "fold")).toBe(true);
    expect(first).not.toBe(second);
    expect(second).toHaveLength(first.length);
    first.forEach((row, index) => expect(sameRow(row, second[index]!)).toBe(true));
  });

  it("sees a block that changed, inside a fold or not", () => {
    const blocks = turn("done");
    const before = foldTurns(groupRows(blocks), false);
    const edited = blocks.map((b, index) => (index === 1 ? { ...b, text: "ls -la" } : b));
    const after = foldTurns(groupRows(edited), false);
    expect(before.some((row, index) => !sameRow(row, after[index]!))).toBe(true);
    const replied = foldTurns(groupRows(blocks.map((b, index) => (index === 4 ? { ...b, text: "more" } : b))), false);
    expect(before.some((row, index) => !sameRow(row, replied[index]!))).toBe(true);
  });

  it("tells rows of another kind apart", () => {
    const [user] = groupRows([block("user", "hi")]);
    const [note] = groupRows([block("tool", "ls")]);
    expect(sameRow(user!, note!)).toBe(false);
  });
});

describe("native reports across frames", () => {
  const agent = (id: string, at: number) =>
    block("tool", "Agent", {
      id,
      at,
      tool: {
        callId: id,
        name: "Agent",
        title: "Agent",
        status: "completed",
        detail: { kind: "agent", description: "look", output: "found it", state: "done" },
      },
    });

  it("draws a report that did not change as the same block, so its rows can sit out a frame", () => {
    const blocks = [block("user", "go", { at: 1 }), agent("call-1", 2), agent("call-2", 3), block("assistant", "streaming", { at: 4, streaming: true })];
    const first = groupRows(blocks).filter((row) => row.kind === "report");
    const second = groupRows(blocks.slice()).filter((row) => row.kind === "report");
    expect(first).toHaveLength(2);
    first.forEach((row, index) => {
      expect(row.kind === "report" && second[index]?.kind === "report" && row.block === second[index]!.block).toBe(true);
    });
    const changed = groupRows([blocks[0]!, { ...blocks[1]!, at: 9 }, blocks[2]!, blocks[3]!]).filter((row) => row.kind === "report");
    expect(first.some((row, index) => !sameRow(row, changed[index]!))).toBe(true);

  });
});

describe("confirmation cards", () => {
  const card = (state: "pending" | "applied", extra: Partial<Block> = {}) =>
    block("system", state === "pending" ? "Waiting for the user to confirm: change its description" : "Description changed", {
      kind: "note",
      confirm: { id: `c-${state}`, kind: "description", action: "set", body: "New.", before: "Old.", state },
      ...extra,
    });

  it("is its own row, never tidied as a note and never folded", () => {
    const rows = foldTurns(
      groupRows([
        block("user", "rewrite your description", { at: 1_000 }),
        block("tool", "update_description", { tool: { callId: "t1", name: "update_description", title: "x", status: "completed" } }),
        card("applied"),
        block("assistant", "done", { at: 5_000, usage: { durationMs: 4_000 } }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "activity", "decision", "message", "footer"]);
    expect(speaker(rows.find((row) => row.kind === "decision")!)).toBe("agent");
  });

  it("is told apart while it waits, so the chat can keep it at the foot", () => {
    const rows = groupRows([block("user", "hi"), card("pending"), block("assistant", "I asked you")]);
    expect(rows.filter(waitsOnConfirm).map((row) => row.kind)).toEqual(["decision"]);
    expect(groupRows([card("applied")]).filter(waitsOnConfirm)).toEqual([]);
  });

  it("keeps a note's words from reading as one", () => {
    // A line a quiet-note pattern would drop, on a card, stays.
    const rows = groupRows([card("pending", { text: "Turn ended" })]);
    expect(kinds(rows)).toEqual(["decision"]);
  });
});

describe("a bot's chat as a DM", () => {
  const call = (callId: string, name = "Bash"): Block => block("tool", name, { tool: { callId, name, title: name, status: "completed" } });
  const start = (callId: string, name: string): Block =>
    block("tool", "delegate", {
      tool: { callId, name: "delegate", title: "delegate", status: "completed", detail: { kind: "message", to: name, text: "go", what: "start", toId: `id-${name}`, toName: name } },
    });
  const note = (text: string): Block => block("system", text, { kind: "note" });
  const dm = (blocks: Block[], working = false) => dmTurns(groupRows(blocks), working, (text) => /^\/(cost|fast)\b/.test(text.trim()));

  it("draws no tools, thinking, notes between calls, fold or footer: the question and the answer", () => {
    const rows = dm([
      block("user", "check the deploy", { at: 1_000 }),
      block("reasoning", "hmm"),
      call("c1"),
      block("assistant", "Looking at it.", { at: 2_000 }),
      call("c2"),
      block("assistant", "All good.", { at: 5_000, usage: { durationMs: 4_000 } }),
    ]);
    expect(kinds(rows)).toEqual(["date", "message", "message"]);
    expect((rows[2] as Extract<Row, { kind: "message" }>).block.text).toBe("All good.");
  });

  it("keeps a long message the bot wrote on the way, which is output rather than a note", () => {
    const list = "Findings:\n- one\n- two";
    const rows = dm([block("user", "go", { at: 1_000 }), call("c1"), block("assistant", list, { at: 2_000 }), call("c2"), block("assistant", "Done.", { at: 3_000, usage: COST })]);
    expect(rows.filter((row) => row.kind === "message").map((row) => (row as Extract<Row, { kind: "message" }>).block.text)).toEqual(["go", list, "Done."]);
  });

  it("draws what the bot sent to the user on the way, short or not, and the answer after it", () => {
    const sent = (text: string, at: number): Block => block("assistant", text, { at, sent: true });
    const rows = dm([
      block("user", "count the files", { at: 1_000 }),
      sent("Counting the files.", 2_000),
      call("c1"),
      block("assistant", "Let me look at the biggest.", { at: 3_000 }),
      call("c2"),
      block("assistant", "42 files; the biggest is store.rs.", { at: 5_000, usage: COST }),
    ]);
    expect(rows.filter((row) => row.kind === "message").map((row) => (row as Extract<Row, { kind: "message" }>).block.text)).toEqual([
      "count the files",
      "Counting the files.",
      "42 files; the biggest is store.rs.",
    ]);
    // Still working, with nothing after it but calls: it shows at once, and the call row does not.
    const live = dm([block("user", "go", { at: 1_000 }), sent("On it.", 2_000), call("c1")], true);
    expect(kinds(live)).toEqual(["date", "message", "message"]);
  });

  it("shows only what was sent when the turn ends with the quiet marker, narration included", () => {
    const blocks = [
      block("user", "go", { at: 1_000 }),
      block("assistant", "Sending a note.", { at: 1_500 }),
      block("assistant", "Looking now.", { at: 2_000, sent: true }),
      call("c1"),
      block("assistant", "Checking one more thing.", { at: 3_000 }),
      block("assistant", "NO_REPLY", { at: 4_000, hidden: true }),
    ];
    const rows = dmTurns(groupRows(blocks), false, () => false, quietNarration(blocks));
    expect(rows.filter((row) => row.kind === "message").map((row) => (row as Extract<Row, { kind: "message" }>).block.text)).toEqual(["go", "Looking now."]);
    // A turn that answers in words keeps them: the set is empty.
    expect(quietNarration([block("user", "go"), block("assistant", "Looking now.", { sent: true }), block("assistant", "Done.")]).size).toBe(0);
  });

  it("groups two agents started one after the other, whatever the bot did between them", () => {
    const rows = dm([
      block("user", "run both", { at: 1_000 }),
      start("d1", "scout"),
      block("reasoning", "now the second"),
      block("assistant", "Starting the other.", { at: 2_000 }),
      start("d2", "lint"),
      block("assistant", "Both are running.", { at: 3_000, usage: COST }),
    ]);
    expect(kinds(rows)).toEqual(["date", "message", "started", "started", "message"]);
  });

  it("keeps letters and the cards where the user acts, and drops the settled one-off approval", () => {
    const ask = block("approval", "Run npm test?", { approval: { requestId: 1, name: "Bash", input: { command: "npm test" } } });
    const oneOff = block("tool", "ls", {
      tool: { callId: "e4", name: "Bash", title: "ls", status: "completed" },
      approval: { requestId: 2, name: "Bash", input: { command: "ls" }, decided: "allow" },
    });
    const rows = dm([block("user", "go", { at: 1_000 }), call("c1"), oneOff, block("user", "fyi", { fromBot: { id: "s", name: "scout" }, letterId: "L1", letterKind: "message", at: 1_500 }), ask], true);
    expect(kinds(rows)).toEqual(["date", "message", "letter", "activity"]);
    expect((rows[3] as Extract<Row, { kind: "activity" }>).blocks).toEqual([ask]);
  });

  it("shows errors, a sign-in prompt and confirmation cards, and no notice", () => {
    const confirm = block("system", "Waiting for the user to confirm: change its description", {
      kind: "note",
      confirm: { id: "c1", kind: "description", action: "set", body: "New.", before: "Old.", state: "pending" },
    });
    const rows = dm([
      block("user", "go", { at: 1_000 }),
      note("Started fresh because the conversation got too long."),
      note("Saved to memory"),
      note("Description changed"),
      note("Routine · morning sweep"),
      note("Created by Conductor"),
      note("Stopped by Conductor"),
      note("Context compacted"),
      confirm,
      block("system", "The turn failed: out of credit", { kind: "error" }),
    ]);
    expect(kinds(rows)).toEqual(["date", "message", "decision", "message"]);
    expect((rows[3] as Extract<Row, { kind: "message" }>).block.kind).toBe("error");
  });

  it("treats the message before more work, in a turn still running, as a note, and the one being written as the reply", () => {
    const running = dm([block("user", "go", { at: 1_000 }), block("assistant", "Let me look.", { at: 2_000 }), call("c1")], true);
    expect(kinds(running)).toEqual(["date", "message"]);
    const writing = dm([block("user", "go", { at: 1_000 }), call("c1"), block("assistant", "Found it", { at: 2_000, streaming: true })], true);
    expect(kinds(writing)).toEqual(["date", "message", "message"]);
  });

  it("keeps what answers something the user did: a slash command's output and a Fast or Auto setting that was refused", () => {
    const rows = dm([
      block("user", "/cost", { at: 1_000 }),
      note("Total cost: $0.12\nTotal duration (API): 41s"),
      block("user", "/Users/me/notes.md what is in here?", { at: 1_500 }),
      note("Saved to memory"),
      block("user", "hi", { at: 2_000 }),
      note("Fast mode is not available: this model does not offer it."),
      note("Saved to memory"),
      block("assistant", "Hello", { at: 3_000, usage: COST }),
    ]);
    expect(rows.filter((row) => row.kind === "message").map((row) => (row as Extract<Row, { kind: "message" }>).block.text)).toEqual([
      "/cost",
      "Total cost: $0.12\nTotal duration (API): 41s",
      "/Users/me/notes.md what is in here?",
      "hi",
      "Fast mode is not available: this model does not offer it.",
      "Hello",
    ]);
  });

  it("leaves a routine's turn with what the bot says and nothing else", () => {
    const rows = dm([note("Routine: morning sweep"), call("c1"), block("assistant", "Nothing new today.", { at: 2_000, usage: COST })]);
    expect(kinds(rows)).toEqual(["message"]);
  });
});

describe("two agents started one after the other", () => {
  const start = (callId: string, name: string): Block =>
    block("tool", "delegate", {
      tool: { callId, name: "delegate", title: "delegate", status: "completed", detail: { kind: "message", to: name, text: "go", what: "start", toId: `id-${name}`, toName: name } },
    });

  it("sit side by side in a finished turn even with one line of work between them, so they draw as one group", () => {
    const rows = foldTurns(
      groupRows([
        block("user", "run both", { at: 1_000 }),
        start("d1", "scout"),
        block("reasoning", "now the second", { at: 1_500 }),
        start("d2", "lint"),
        block("assistant", "Both are running.", { at: 3_000, usage: COST }),
      ]),
      false,
    );
    expect(kinds(rows)).toEqual(["date", "message", "fold", "started", "started", "message", "footer"]);
  });

  it("keep their own rows when a message the reader sees comes between them", () => {
    const said = "Scout is on it.\n\n- one\n- two";
    const rows = foldTurns(groupRows([block("user", "run both", { at: 1_000 }), start("d1", "scout"), block("assistant", said, { at: 2_000 }), start("d2", "lint"), block("assistant", "Done.", { at: 3_000, usage: COST })]), false);
    expect(kinds(rows.filter((row) => row.kind === "started" || row.kind === "message"))).toEqual(["message", "started", "message", "started", "message"]);
  });
});
