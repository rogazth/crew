import { describe, expect, it } from "vitest";
import type { Block, ToolDetail } from "../lib/protocol";
import { cleanEdge, cleanFoot, isOffered, rowOf, rowsOf, sameRow, sameShape, withOlder, type Row, type RowsOf } from "./transcriptRows";

let at = new Date(2026, 4, 4, 10).getTime();
const block = (role: Block["role"], id: string, more: Partial<Block> = {}): Block => ({ id, role, text: id, at: (at += 1000), ...more });
const me = (id: string, more?: Partial<Block>) => block("user", id, more);
const says = (id: string, more?: Partial<Block>) => block("assistant", id, more);
const thinks = (id: string) => block("reasoning", id);
const tool = (id: string, detail?: ToolDetail, more: Partial<Block> = {}) =>
  block("tool", id, { tool: { callId: id, name: "Bash", title: id, status: "completed", ...(detail && { detail }) }, ...more });
/** A permission that was given, which is the call it was for by now. */
const given = (id: string) => tool(id, undefined, { approval: { requestId: 3, name: "Bash", decided: "allow" } });
/** A permission asked after its call was written, as Claude does it: the call is before it, in a block of its own. */
const asksFor = (call: Block, decided?: "allow" | "deny") => block("approval", `ask ${call.id}`, { text: call.tool!.title, approval: { requestId: 5, name: "Bash", ...(decided && { decided }) } });
const letter = (id: string) => me(id, { fromBot: { id: "b1", name: "Atlas" }, letterId: id });

const SESSION: RowsOf = { bot: false, marker: true, working: false, more: false };
const BOT: RowsOf = { ...SESSION, bot: true };

/** Each row as one word: who said it, or how many steps, "+" while it is the one going on. */
const drawn = (blocks: Block[], options = SESSION) => rowsOf(blocks, options).map(word);
const word = (row: Row) => (row.kind === "work" ? `${row.steps.length} steps${row.live ? "+" : ""}` : row.kind === "said" ? `${row.by}:${row.id}` : `${row.kind}:${row.id}`);

describe("a session", () => {
  it("folds what was done between two texts into one line, and leaves the texts alone", () => {
    expect(drawn([me("a"), thinks("t"), tool("1"), tool("2"), says("b"), tool("3"), says("c")])).toEqual(["me:a", "3 steps", "agent:b", "1 steps", "agent:c"]);
  });

  it("says how long it took, from the first step to what came after", () => {
    const [, work] = rowsOf([me("a"), tool("1"), tool("2"), says("b")], SESSION);
    expect(work).toMatchObject({ kind: "work", ms: 2000 });
  });

  it("is on its last work only while nothing was said after it", () => {
    const working = { ...SESSION, working: true };
    expect(drawn([me("a"), tool("1"), says("b"), tool("2")], working)).toEqual(["me:a", "1 steps", "agent:b", "1 steps+"]);
    expect(drawn([me("a"), tool("1"), says("b")], working)).toEqual(["me:a", "1 steps", "agent:b"]);
  });

  it("gives letters and agents a line of their own, after the work they were in", () => {
    const start = tool("s", { kind: "message", to: "Scout", text: "Look", letterId: "l", what: "start" });
    const agent = tool("g", { kind: "agent", description: "Explore" });
    const peek = tool("p", { kind: "crew", verb: "list_peers", targets: [] });
    expect(drawn([me("a"), tool("1"), start, peek, says("b"), agent, letter("r")])).toEqual(["me:a", "2 steps", "line:s", "agent:b", "line:g", "line:r"]);
  });

  it("shows agents that were started one after the other in one line", () => {
    const start = (id: string) => tool(id, { kind: "message", to: id, text: "Look", letterId: id, what: "start" });
    const wrote = tool("w", { kind: "message", to: "Scout", text: "Look", letterId: "w" });
    const rows = rowsOf([me("a"), start("1"), tool("t"), start("2"), start("3"), wrote, start("4"), says("b")], SESSION);
    expect(rows.map(word)).toEqual(["me:a", "1 steps", "started:1", "line:w", "line:4", "agent:b"]);
    expect(rows[2]).toMatchObject({ lines: ["1", "2", "3"] });
    expect(sameRow(rows[2], { ...rows[2], lines: ["1", "2", "3"] } as Row)).toBe(rows[2]);
  });

  it("shows what waits for the person, and leaves what they answered in its place", () => {
    const asks = (id: string, decided?: "allow" | "deny") => block("approval", id, { approval: { requestId: 1, name: "Bash", ...(decided && { decided }) } });
    const question = block("question", "q", { question: { requestId: 4, questions: [] } });
    expect(drawn([asks("d", "deny"), given("g"), asks("p"), question])).toEqual(["ask:d", "ask:g", "ask:p", "ask:q"]);
  });

  it("keeps what was allowed to a subagent as a row, with none of the chat's own calls", () => {
    const call = tool("c");
    const forMate = block("approval", "m", { text: call.tool!.title, approval: { requestId: 9, name: "Bash", decided: "allow", subagent: { id: "s", name: "Scout" } } as NonNullable<Block["approval"]> });
    expect(drawn([me("a"), call, forMate, says("b")])).toEqual(["me:a", "1 steps", "ask:m", "agent:b"]);
  });

  it("leaves out the call a question came by", () => {
    const question = block("question", "q", { question: { requestId: 4, questions: [] } });
    const call = tool("c", undefined, { tool: { callId: "c", name: "question", title: "Question", status: "pending" } });
    expect(drawn([me("a"), tool("1"), call, question])).toEqual(["me:a", "1 steps", "ask:q"]);
  });

  it("keeps the last of the permissions given between two texts, and the denied ones, once the turn is over", () => {
    const denied = block("approval", "d", { approval: { requestId: 2, name: "Bash", decided: "deny" } });
    const turn = () => [me("a"), given("1"), given("2"), tool("t"), given("3"), tool("u"), denied, given("4"), says("b")];
    expect(drawn(turn())).toEqual(["me:a", "3 steps", "ask:3", "1 steps", "ask:d", "ask:4", "agent:b"]);
    expect(drawn(turn(), { ...SESSION, working: true })).toEqual(["me:a", "ask:1", "ask:2", "1 steps", "ask:3", "1 steps", "ask:d", "ask:4", "agent:b"]);
    expect(drawn([...turn(), me("c"), given("5")], { ...SESSION, working: true }).slice(0, 3)).toEqual(["me:a", "3 steps", "ask:3"]);
  });

  it("shows a permission and the call it is for as one, where the call was written first", () => {
    const [no, yes, last] = [tool("no"), tool("yes"), tool("last")];
    const turn = [me("a"), tool("1"), no, asksFor(no, "deny"), yes, asksFor(yes, "allow"), last, asksFor(last, "allow"), says("b")];
    const over = rowsOf(turn, SESSION);
    expect(over.map(word)).toEqual(["me:a", "1 steps", "ask:ask no", "1 steps", "ask:ask last", "agent:b"]);
    expect(over.slice(2, 5)).toEqual([expect.not.objectContaining({ call: "no" }), expect.objectContaining({ steps: ["yes"] }), expect.objectContaining({ call: "last" })]);
    expect(rowOf(over.map((row) => row.id), new Map(over.map((row) => [row.id, row])), turn, 6)).toEqual({ row: "ask last", whole: true });
  });

  it("does not say that a call ran, or that it goes on with the one before, while it asks for leave", () => {
    const working = { ...SESSION, working: true };
    const calls = [tool("1"), tool("2", undefined, { tool: { callId: "2", name: "Bash", title: "2", status: "pending" } }), tool("3")];
    expect(drawn([me("a"), tool("0"), ...calls, asksFor(calls[1]!)], working)).toEqual(["me:a", "3 steps", "ask:ask 2"]);
    expect(drawn([me("a"), tool("0"), calls[1]!, asksFor(calls[1]!, "allow")], working)).toEqual(["me:a", "1 steps", "ask:ask 2"]);
    // The same command in an earlier turn is another call.
    expect(drawn([me("a"), calls[0]!, me("b"), asksFor(calls[0]!)], working)).toEqual(["me:a", "1 steps", "me:b", "ask:ask 1"]);
  });

  it("leaves out what is hidden or housekeeping, and keeps every other line", () => {
    const rows = drawn([me("h", { hidden: true }), block("system", "n", { text: "Turn ended" }), block("system", "e", { kind: "error" }), says("NO_REPLY", { hidden: true }), says("", { streaming: true })]);
    expect(rows).toEqual(["line:e"]);
  });

  it("draws the files a call put in front of the person as something said", () => {
    const shared = tool("f", undefined, { files: [{ name: "a.png", path: "/a.png" }] });
    shared.tool!.name = "SendUserFile";
    expect(drawn([tool("1"), shared])).toEqual(["1 steps", "agent:f"]);
  });
});

describe("a bot", () => {
  it("says its answer, and folds its notes on the way with its work", () => {
    expect(drawn([me("a"), says("Looking"), tool("1"), says("done")], BOT)).toEqual(["me:a", "2 steps", "agent:done"]);
  });

  it("says what it sent on the way, and a list or a long text", () => {
    const list = says("- one\n- two");
    expect(drawn([me("a"), says("hello", { sent: true }), tool("1"), list, tool("2"), says("done")], BOT)).toEqual(["me:a", "agent:hello", "1 steps", `agent:${list.id}`, "1 steps", "agent:done"]);
  });

  it("says a message to the person once, though the call that sent it is there too", () => {
    const send = (more: object = {}) => tool("m", { kind: "message", to: "user", text: "Looking", ...more });
    expect(drawn([me("a"), send(), says("Looking", { sent: true }), tool("1"), says("done")], BOT)).toEqual(["me:a", "agent:Looking", "1 steps", "agent:done"]);
    expect(drawn([me("a"), send({ error: "Too long" }), says("done")], BOT)).toEqual(["me:a", "line:m", "agent:done"]);
    expect(drawn([me("a"), send({ to: "Scout" }), says("done")], BOT)).toEqual(["me:a", "line:m", "agent:done"]);
    expect(sameShape(send(), send({ error: "Too long" }))).toBe(false);
  });

  it("never says that its conversation was started afresh, however old the note", () => {
    const cuts = [block("system", "q", { kind: "quiet", text: "The conversation starts afresh" }), block("system", "n", { kind: "note", text: "Started fresh because the context was full" })];
    expect(drawn([me("a"), ...cuts, says("done")], BOT)).toEqual(["me:a", "agent:done"]);
  });

  it("shows nothing of a turn nobody asked for and that had nothing to say", () => {
    const routine = me("r", { hidden: true });
    expect(drawn([routine, says("Checking"), tool("1"), says("NO_REPLY", { hidden: true })], BOT)).toEqual([]);
    expect(drawn([routine, says("news", { sent: true }), tool("1"), says("NO_REPLY", { hidden: true })], BOT)).toEqual(["agent:news"]);
    expect(drawn([me("a"), tool("1"), says("NO_REPLY", { hidden: true })], BOT)).toEqual(["me:a", "1 steps"]);
  });

  it("holds an answer that could still be the marker, and shows one that is not", () => {
    const working = { ...BOT, working: true };
    expect(drawn([me("a"), says("NO_RE", { streaming: true })], working)).toEqual(["me:a"]);
    expect(drawn([me("a"), says("Not yet", { streaming: true })], working)).toEqual(["me:a", "agent:Not yet"]);
    // A subagent's last words are its result, whatever they are.
    expect(drawn([says("NO_REPLY")], { ...SESSION, marker: false })).toEqual(["agent:NO_REPLY"]);
  });

  it("has one tail and one face to a run, whatever happened in the middle of it", () => {
    const rows = rowsOf([me("a"), says("x", { sent: true }), letter("l"), tool("1"), says("done"), me("b")], BOT);
    expect(rows.filter((row) => row.last && row.by === "agent").map((row) => row.id)).toEqual(["done"]);
  });

  it("ends each side's run of bubbles in one tail, close to each other", () => {
    const rows = rowsOf([me("a"), me("b"), says("x", { sent: true }), says("y", { sent: true })], BOT);
    expect(rows.map((row) => [row.gap, row.last])).toEqual([["none", false], ["tight", true], ["far", false], ["tight", true]]);
  });
});

describe("days", () => {
  const on = (day: number, id: string) => me(id, { at: new Date(2026, 4, day, 9).getTime() });
  const days = (more: boolean) => rowsOf([on(1, "a"), on(1, "b"), on(3, "c")], { ...SESSION, more }).map((row) => row.day !== null);

  it("marks where a new one starts, and the first only when it is the chat's first", () => {
    expect(days(false)).toEqual([true, false, true]);
    expect(days(true)).toEqual([false, false, true]);
  });
});

describe("a page that starts in the middle", () => {
  it("starts at the first thing said, or at a bot's first whole turn", () => {
    const blocks = [tool("1"), tool("2"), says("b"), me("c")];
    expect(cleanEdge(blocks, { bot: false, more: true })).toBe(2);
    expect(cleanEdge(blocks, { bot: true, more: true })).toBe(3);
    expect(cleanEdge(blocks, { bot: true, more: false })).toBe(0);
    expect(cleanEdge([tool("1")], { bot: false, more: true })).toBe(-1);
    expect(drawn(blocks, { ...SESSION, more: true })).toEqual(["agent:b", "me:c"]);
  });
});

describe("a page that does not reach the end", () => {
  it("ends before the last row that may go on after it", () => {
    const blocks = [me("a"), tool("1"), says("b"), tool("2")];
    expect(cleanFoot(blocks, false)).toBe(2);
    expect(cleanFoot(blocks, true)).toBe(0);
    expect(cleanFoot([tool("1")], false)).toBe(0);
  });
});

describe("the row that has a block", () => {
  const blocks = [me("a"), tool("1"), tool("2"), says("b"), tool("3", undefined, { hidden: true })];
  const row = new Map(rowsOf(blocks, SESSION).map((one) => [one.id, one]));
  const find = (at: number) => rowOf([...row.keys()], row, blocks, at);

  it("is its own, or the line it is in", () => {
    expect(find(0)).toEqual({ row: "a", whole: true });
    expect(find(2)).toEqual({ row: "1", whole: true });
  });

  it("is the one before it when it is not drawn", () => {
    expect(find(4)).toEqual({ row: "b", whole: false });
    expect(find(99)).toEqual({ row: "b", whole: false });
    expect(rowOf([], new Map(), [], 0)).toBeNull();
  });
});

describe("what a bot offers to choose", () => {
  const offers = (id: string) => says(id, { sent: true, choices: [{ label: "Mail" }] });
  /** The ones that can still be chosen. */
  const open = (...blocks: Block[]) => {
    const row = new Map(rowsOf(blocks, BOT).map((one) => [one.id, one]));
    const byId = new Map(blocks.map((one) => [one.id, one]));
    return blocks.flatMap(({ id, choices }) => (choices && isOffered([...row.keys()], row, byId, id) ? [id] : []));
  };

  it("stays whatever is said or done after it, but by the person", () => {
    expect(open(me("a"), offers("b"))).toEqual(["b"]);
    expect(open(offers("b"), tool("1"), says("more", { sent: true }))).toEqual(["b"]);
    expect(open(offers("b"), me("routine", { hidden: true }), tool("1"), says("report"))).toEqual(["b"]);
    expect(open(offers("b"), letter("l"), says("answer"))).toEqual(["b"]);
    expect(open(offers("b"), me("a"))).toEqual([]);
    expect(open(offers("b"), me("a"), says("answer"))).toEqual([]);
  });

  it("goes when something else is offered", () => {
    expect(open(offers("b"), says("more", { sent: true }), offers("c"))).toEqual(["c"]);
  });
});

describe("older blocks before the rows there are", () => {
  /** The same ones each time, but no two chats alike. */
  let seed = 7;
  const pick = <T,>(from: readonly T[]): T => from[(seed = (seed * 48271) % 2147483647) % from.length]!;
  const kinds: ((id: string) => Block)[] = [me, me, says, says, thinks, tool, tool, letter, (id) => me(id, { hidden: true }), (id) => says(id, { text: "NO_REPLY" }), (id) => says(id, { sent: true }), given,
    (id) => asksFor(tool(`${Number(id) - 1}`), "allow"), (id) => asksFor(tool(`${Number(id) - 1}`), "deny"),
    (id) => tool(id, { kind: "agent", description: id } as unknown as ToolDetail), (id) => block("system", id, { kind: "note" }), (id) => { at += 5e7; return tool(id); }]; // prettier-ignore

  it("are the rows of all of it, made whole", () => {
    let met = 0;
    for (let chat = 0; chat < 600; chat += 1) {
      const blocks = Array.from({ length: 24 }, (_, n) => pick(kinds)(`${n}`));
      const added = 1 + (chat % 20);
      const options = { bot: chat % 2 === 0, marker: true, working: chat % 3 === 0 };
      const held = rowsOf(blocks.slice(added), { ...options, more: true });
      const made = withOlder(held, blocks, added, { ...options, more: chat % 5 === 0 });
      if (!made) continue;
      met += 1;
      expect(made).toEqual(rowsOf(blocks, { ...options, more: chat % 5 === 0 }));
    }
    expect(met).toBeGreaterThan(200);
  });
});

describe("what did not change", () => {
  it("is the same row, steps and all", () => {
    const blocks = [me("a"), tool("1"), says("b")];
    const held = rowsOf(blocks, SESSION);
    const next = rowsOf([...blocks, says("c")], SESSION);
    expect(sameRow(held[1], next[1]!)).toBe(held[1]);
    expect(sameRow(held[2], next[2]!)).not.toBe(held[2]);
  });

  it("is a text that goes on, but not one that begins or stops being the marker", () => {
    const text = says("Hello", { streaming: true });
    expect(sameShape(text, { ...text, text: "Hello there" })).toBe(true);
    expect(sameShape({ ...text, text: "" }, text)).toBe(false);
    expect(sameShape({ ...text, text: "NO" }, { ...text, text: "NOT" })).toBe(false);
    expect(sameShape(text, { ...text, streaming: false })).toBe(false);
  });

  it("is not a question that was answered: what goes on after it is work again", () => {
    const question = block("question", "q", { question: { requestId: 1, questions: [] } });
    expect(sameShape(question, { ...question, question: { ...question.question!, answers: {} } })).toBe(false);
  });
});
