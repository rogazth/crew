import { describe, expect, it } from "vitest";
import { applyEvent, choicePicks, isOpen, mateOf, newBlock, settleTurn, timeCall, type Block, type HarnessEvent, type Question } from "./blocks";

const QUESTIONS: Question[] = [
  { question: "Pick a color", header: "Color", multiSelect: false, options: [{ label: "Red" }, { label: "Blue" }] },
  { question: "Pick toppings", header: "Toppings", multiSelect: true, options: [{ label: "Cheese" }, { label: "Ham" }] },
];

function run(events: Parameters<typeof applyEvent>[1][], start: Block[] = []): Block[] {
  return events.reduce(applyEvent, start);
}

describe("streaming", () => {
  it("keeps assistant and reasoning in separate rows", () => {
    const blocks = run([
      { type: "reasoning.delta", text: "Let me " },
      { type: "reasoning.delta", text: "think." },
      { type: "message.delta", text: "Done." },
      { type: "message.delta", text: " Really." },
    ]);
    expect(blocks.map((b) => [b.role, b.text, b.streaming ?? false])).toEqual([
      ["reasoning", "Let me think.", false],
      ["assistant", "Done. Really.", true],
    ]);
  });
});

describe("questions", () => {
  it("replaces the pending AskUserQuestion tool row with the card", () => {
    const blocks = run([
      { type: "tool.started", callId: "t1", name: "AskUserQuestion", title: "AskUserQuestion" },
      { type: "question.requested", requestId: 1, questions: QUESTIONS },
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.role).toBe("question");
    expect(blocks[0]?.text).toBe("Color");
    expect(isOpen(blocks[0]!)).toBe(true);
  });

  it("stores answers and closes", () => {
    const blocks = run([
      { type: "question.requested", requestId: 1, questions: QUESTIONS },
      { type: "question.resolved", requestId: 1, answers: { "Pick a color": "Red" } },
    ]);
    expect(blocks[0]?.question?.answers).toEqual({ "Pick a color": "Red" });
    expect(isOpen(blocks[0]!)).toBe(false);
  });

  it("marks a null answer as dismissed", () => {
    const blocks = run([
      { type: "question.requested", requestId: 1, questions: QUESTIONS },
      { type: "question.resolved", requestId: 1, answers: null },
    ]);
    expect(blocks[0]?.question?.dismissed).toBe(true);
  });

  it("dismisses an unanswered question when the turn settles", () => {
    const blocks = settleTurn(run([{ type: "question.requested", requestId: 1, questions: QUESTIONS }]), "interrupted");
    expect(blocks[0]?.question?.dismissed).toBe(true);
    expect(isOpen(blocks[0]!)).toBe(false);
  });
});

describe("approvals", () => {
  it("keeps the input and folds the allowed call into one row", () => {
    const input = { command: "npm run lint" };
    const blocks = run([
      { type: "approval.requested", requestId: 1, name: "Bash", title: "npm run lint", input },
      { type: "approval.resolved", requestId: 1, decision: "always" },
      { type: "tool.started", callId: "t1", name: "Bash", title: "npm run lint" },
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.role).toBe("tool");
    expect(blocks[0]?.approval?.decided).toBe("always");
  });

  it("keeps a denied call as its own row", () => {
    const blocks = run([
      { type: "approval.requested", requestId: 1, name: "Bash", title: "rm -rf dist" },
      { type: "approval.resolved", requestId: 1, decision: "deny" },
      { type: "tool.started", callId: "t1", name: "Bash", title: "rm -rf dist" },
    ]);
    expect(blocks.map((b) => b.role)).toEqual(["approval", "tool"]);
  });

  it("keeps what is asked for a subagent as its own row, open past the end of the turn", () => {
    const subagent = { id: "s1", name: "Linux port" };
    const asks = { type: "approval.requested", requestId: 7, name: "Bash", title: "npm publish", always: false, subagent } as HarnessEvent;
    const open = run([asks, { type: "turn.completed" }, { type: "session.ended" }]);
    expect(mateOf(open[0]!)).toEqual(subagent);
    expect(isOpen(open[0]!)).toBe(true);
    const given = run([{ type: "approval.resolved", requestId: 7, decision: "allow" }, { type: "tool.started", callId: "t1", name: "Bash", title: "npm publish" }], open);
    expect(given.map((b) => [b.role, b.approval?.decided])).toEqual([["approval", "allow"], ["tool", undefined]]);
  });
});

describe("daemon appends", () => {
  it("projects a user row from user.message", () => {
    const blocks = run([{ type: "user.message", text: "hi", hidden: true }]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.role).toBe("user");
    expect(blocks[0]?.text).toBe("hi");
    expect(blocks[0]?.hidden).toBe(true);
  });

  it("keeps the sender on a row a bot wrote", () => {
    const blocks = run([
      { type: "user.message", text: "ping", fromBot: { id: "a1", name: "Crew" } },
    ]);
    expect(blocks[0]?.fromBot).toEqual({ id: "a1", name: "Crew" });
  });

  it("keeps what kind of letter a bot wrote", () => {
    const blocks = run([
      { type: "user.message", text: "done", fromBot: { id: "a1", name: "scout" }, letterId: "L1", letterKind: "report" },
      { type: "user.message", text: "hi", fromBot: { id: "a1", name: "scout" } },
    ]);
    expect(blocks.map((b) => b.letterKind)).toEqual(["report", undefined]);
  });

  it("projects a system row from system.message", () => {
    const blocks = run([{ type: "system.message", text: "Stopped" }]);
    expect(blocks.map((b) => [b.role, b.text])).toEqual([["system", "Stopped"]]);
  });
});

describe("turn end", () => {
  it("pins usage on the reply the turn ended with", () => {
    const blocks = run(
      [
        { type: "message.delta", text: "ok" },
        { type: "turn.completed", usage: { costUsd: 0.01 } },
      ],
      [newBlock("user", "hi")],
    );
    expect(blocks.at(-1)?.usage).toEqual({ costUsd: 0.01 });
    expect(blocks.at(-1)?.streaming).toBe(false);
  });

  // An agentic run ends on its last tool call as often as on a sentence. The
  // cost is the turn's either way, and hanging it on a reply from further up
  // reads as what that reply cost — or is lost, when the window starts below it.
  it("pins usage on a tool row when the turn ended on one", () => {
    const blocks = run(
      [
        { type: "message.delta", text: "on it" },
        { type: "message.completed" },
        { type: "tool.started", callId: "c1", name: "bash", title: "npm test" },
        { type: "tool.updated", callId: "c1", status: "completed" },
        { type: "turn.completed", usage: { costUsd: 0.02 } },
      ],
      [newBlock("user", "hi")],
    );
    const last = blocks.at(-1);
    expect(last?.role).toBe("tool");
    expect(last?.usage).toEqual({ costUsd: 0.02 });
    expect(blocks.find((b) => b.role === "assistant")?.usage).toBeUndefined();
  });

  it("hides a reply that repeats the turn's error and keeps its cost on the note", () => {
    const text = "Failed to authenticate: OAuth session expired and could not be refreshed";
    const blocks = run([
      { type: "user.message", text: "hi" },
      { type: "message.delta", text },
      { type: "turn.completed", usage: { durationMs: 1000 } },
      { type: "session.error", message: `${text}\n` },
    ]);
    const reply = blocks.find((block) => block.role === "assistant");
    expect(reply?.hidden).toBe(true);
    expect(reply?.usage).toBeUndefined();
    const note = blocks.at(-1);
    expect(note?.role).toBe("system");
    expect(note?.text).toBe(`${text}\n`);
    expect(note?.usage).toEqual({ durationMs: 1000 });
  });

  it("says what a system line is for: an error unless the writer said otherwise", () => {
    const blocks = run([
      { type: "session.error", message: "boom" },
      { type: "session.error", message: "Interrupted", kind: "quiet" },
      { type: "session.note", message: "Context compacted", kind: "note" },
      { type: "session.note", message: "an older writer" },
      { type: "system.message", text: "Stopped", kind: "quiet" },
      { type: "system.message", text: "You wrote to Scout", letterId: "L1" },
    ]);
    expect(blocks.map((block) => block.kind)).toEqual(["error", "quiet", "note", undefined, "quiet", undefined]);
  });

  it("keeps a reply that is not the error", () => {
    const blocks = run([
      { type: "user.message", text: "hi" },
      { type: "message.delta", text: "on it" },
      { type: "session.error", message: "boom" },
    ]);
    expect(blocks.find((block) => block.role === "assistant")?.hidden).toBeUndefined();
    expect(blocks.at(-1)?.text).toBe("boom");
    expect(blocks.at(-1)?.usage).toBeUndefined();
  });

  it("leaves an earlier turn's identical reply where it is", () => {
    const blocks = run([
      { type: "user.message", text: "first" },
      { type: "message.delta", text: "boom" },
      { type: "message.completed" },
      { type: "user.message", text: "second" },
      { type: "session.error", message: "boom" },
    ]);
    expect(blocks.find((block) => block.role === "assistant")?.hidden).toBeUndefined();
    expect(blocks.at(-1)?.role).toBe("system");
  });

  it("keeps quiet when the turn brought no usage with it", () => {
    const blocks = run([{ type: "message.delta", text: "ok" }, { type: "turn.completed" }], [
      newBlock("user", "hi"),
    ]);
    expect(blocks.at(-1)?.usage).toBeUndefined();
  });
});

describe("a quiet reply", () => {
  const tool = [
    { type: "tool.started", callId: "c1", name: "bash", title: "git status" },
    { type: "tool.updated", callId: "c1", status: "completed" },
  ] as const;
  const turn = (first: readonly Parameters<typeof applyEvent>[1][], reply: string) => [
    ...first,
    { type: "message.delta", text: reply } as const,
    { type: "turn.completed", usage: { costUsd: 0.03 } } as const,
    { type: "reply.quiet" } as const,
  ];

  // Mirrors `a_quiet_reply_is_hidden_and_its_cost_moves_to_the_step_before` in crew-core's blocks.rs.
  it("is hidden and its cost moves to the step before", () => {
    const blocks = run(turn(tool, "NO_REPLY"), [newBlock("user", "check the deploy")]);
    const [, step, reply] = blocks;
    expect(step?.role).toBe("tool");
    expect(reply).toMatchObject({ role: "assistant", hidden: true });
    expect(reply?.usage).toBeUndefined();
    expect(step?.usage).toEqual({ costUsd: 0.03 });
    expect(step?.at).toBe(reply?.at);
  });

  it("keeps its cost on the hidden block when the turn was only the marker", () => {
    const routine = { ...newBlock("user", "any news?"), hidden: true };
    const blocks = run(turn([], "**NO_REPLY**"), [newBlock("assistant", "earlier"), routine]);
    expect(blocks.at(-1)).toMatchObject({ hidden: true, usage: { costUsd: 0.03 } });
    expect(blocks[0]?.usage).toBeUndefined();
    expect(blocks[0]?.hidden).toBeUndefined();
  });

  it("leaves a real reply alone", () => {
    for (const said of ["Nothing new. NO_REPLY", "Done.", ""]) {
      const blocks = run(turn(tool, said), [newBlock("user", "check the deploy")]);
      expect(blocks.find((b) => b.role === "assistant")?.hidden, said).toBeUndefined();
      expect(blocks[1]?.usage, said).toBeUndefined();
    }
    const old = newBlock("assistant", "NO_REPLY");
    expect(run([{ type: "reply.quiet" }], [old, newBlock("user", "hi")])[0]?.hidden).toBeUndefined();
  });
});

describe("a message a bot sent to the user", () => {
  // Mirrors `a_message_sent_to_the_user_is_no_reply_and_the_marker_hides_alone` in crew-core's blocks.rs.
  it("is a whole assistant block of its own, after what the model had half said", () => {
    const blocks = run([
      { type: "message.delta", text: "Let me" },
      { type: "message.sent", text: "Counting.\n---\nBack soon." },
    ], [newBlock("user", "count")]);
    expect(blocks.map((b) => [b.role, b.streaming ?? false, b.sent ?? false])).toEqual([
      ["user", false, false],
      ["assistant", false, false],
      ["assistant", false, true],
    ]);
    expect(blocks[2]?.text).toBe("Counting.\n---\nBack soon.");
  });

  it("is never the turn's quiet reply: the marker after it hides, and it stays", () => {
    const blocks = run(
      [
        { type: "message.sent", text: "On it." },
        { type: "message.delta", text: "NO_REPLY" },
        { type: "turn.completed", usage: { costUsd: 0.01 } },
        { type: "reply.quiet" },
      ],
      [newBlock("user", "go")],
    );
    expect(blocks.find((b) => b.sent)?.hidden).toBeUndefined();
    expect(blocks.at(-1)).toMatchObject({ hidden: true });
    // Nothing but the message: its text is not the marker either, so a quiet event after it hides nothing.
    const only = run([{ type: "message.sent", text: "NO_REPLY" }, { type: "reply.quiet" }], [newBlock("user", "go")]);
    expect(only.at(-1)?.hidden).toBeUndefined();
  });
});

describe("confirmation cards", () => {
  const confirm = { id: "c1", kind: "description" as const, action: "set", body: "New.", before: "Old.", state: "pending" as const };

  it("draws a pending card as a system line, and a window that knows nothing of the field keeps the text", () => {
    const blocks = run([
      { type: "message.delta", text: "Let me change it" },
      { type: "system.message", text: "Waiting for the user to confirm: change its description", kind: "note", confirm },
    ]);
    expect(blocks.map((b) => [b.role, b.streaming ?? false, b.confirm?.state])).toEqual([
      ["assistant", false, undefined],
      ["system", false, "pending"],
    ]);
    // The same event without the field is the note its text is.
    expect(run([{ type: "system.message", text: "Waiting", kind: "note" }])[0]!.confirm).toBeUndefined();
  });

  it("settles the card with the state and the line a model reads, and only that card", () => {
    const blocks = run([
      { type: "system.message", text: "Waiting", kind: "note", confirm },
      { type: "system.message", text: "Waiting", kind: "note", confirm: { ...confirm, id: "c2" } },
      { type: "confirm.resolved", confirmId: "c1", state: "applied", text: "Description changed" },
    ]);
    expect(blocks.map((b) => [b.confirm?.id, b.confirm?.state, b.text])).toEqual([
      ["c1", "applied", "Description changed"],
      ["c2", "pending", "Waiting"],
    ]);
    // One that is not there changes nothing.
    expect(run([{ type: "confirm.resolved", confirmId: "nope", state: "declined", text: "x" }], blocks)).toBe(blocks);
  });
});

describe("a bot's offer", () => {
  const offer = (id: string): Block => ({ id, role: "assistant", text: "Where to?", sent: true, choices: [{ label: "Mail" }, { label: "Budget" }] });
  const note: Block = { id: "n", role: "user", text: "<first_message>", hidden: true };

  it("is answered by a message that says one of its choices, sent or still waiting", () => {
    const mail: Block = { id: "u", role: "user", text: "Mail" };
    expect([...choicePicks([note, offer("a"), mail])]).toEqual([["a", { answer: mail, index: 0 }]]);
    const waiting: Block = { id: "queued-1", role: "user", text: "Budget", streaming: true, letterId: "1" };
    expect(choicePicks([offer("a"), waiting]).get("a")).toEqual({ answer: waiting, index: 1 });
    // Two open: the newest that has the choice takes it; the other closes unanswered.
    const other: Block = { ...offer("c"), choices: [{ label: "Calendar" }] };
    expect([...choicePicks([offer("a"), other, mail]).keys()]).toEqual(["a"]);
    expect([...choicePicks([offer("a"), offer("c"), mail]).keys()]).toEqual(["c"]);
  });

  it("is not answered by anything else the user says", () => {
    expect(choicePicks([offer("a"), { id: "u", role: "user", text: "Mail, and the budget" }]).size).toBe(0);
    expect(choicePicks([offer("a"), { id: "u", role: "user", text: "Mail", files: [{ path: "/a.png", name: "a.png" }] }]).size).toBe(0);
    expect(choicePicks([offer("a"), { id: "u", role: "user", text: "Mail", fromBot: { id: "b", name: "Atlas" } }]).size).toBe(0);
    // Once something else was said, the offer is closed: a later "Mail" is a message of its own.
    expect(choicePicks([offer("a"), { id: "u", role: "user", text: "Hold on" }, { id: "v", role: "user", text: "Mail" }]).size).toBe(0);
    // A hidden prompt (a routine's) does not close it.
    expect(choicePicks([offer("a"), note, { id: "u", role: "user", text: "Mail" }]).has("a")).toBe(true);
  });

  it("arrives on the message the bot sends", () => {
    const [block] = applyEvent([], { type: "message.sent", text: "Where to?", choices: [{ label: "Mail" }] });
    expect(block!.choices).toEqual([{ label: "Mail" }]);
  });
});

describe("files an agent sends the user", () => {
  it("ride on the sent message, with or without words", () => {
    const pdf = { path: "/data/media/files/ab/Q3.pdf", name: "Q3.pdf", kind: "file" as const, size: 2048 };
    const [said] = applyEvent([], { type: "message.sent", text: "The export", files: [pdf] });
    expect(said).toMatchObject({ role: "assistant", sent: true, text: "The export", files: [pdf] });
    const [alone] = applyEvent([], { type: "message.sent", text: "", files: [pdf] });
    expect(alone).toMatchObject({ text: "", files: [pdf] });
    const [none] = applyEvent([], { type: "message.sent", text: "hi", files: [] });
    expect(none!.files).toBeUndefined();
  });
});

describe("how long a call took", () => {
  const start = (callId: string): HarnessEvent => ({ type: "tool.started", callId, name: "Bash", title: "ls" });
  const end = (callId: string): HarnessEvent => ({ type: "tool.updated", callId, status: "completed" });
  const live = (blocks: Block[], event: HarnessEvent, now: number) => timeCall(applyEvent(blocks, event), event, now);

  it("is counted from its start to its first end", () => {
    const [block] = applyEvent([], start("c"));
    const once = live([{ ...block!, at: 1000 }], end("c"), 3500);
    expect(once[0]!.tool!.durationMs).toBe(2500);
    expect(live(once, end("c"), 9000)[0]!.tool!.durationMs).toBe(2500);
    expect(live([{ ...block!, at: 1000 }], { type: "tool.updated", callId: "c", title: "ls -a" }, 3500)[0]!.tool!.durationMs).toBeUndefined();
  });

  it("is counted for a subagent's steps too", () => {
    const agent = applyEvent([], { type: "tool.started", callId: "a", name: "Agent", title: "Look", detail: { kind: "agent", description: "Look" } });
    const started = applyEvent(agent, { type: "subagent.event", callId: "a", event: start("s") });
    const ended = live(started, { type: "subagent.event", callId: "a", event: end("s") }, Date.now() + 4000);
    const { detail } = ended[0]!.tool!;
    expect(detail?.kind === "agent" && detail.steps![0]!.tool!.durationMs).toBeGreaterThanOrEqual(4000);
  });
});
