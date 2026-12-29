import { describe, expect, it } from "vitest";
import type { Session } from "../lib/types";
import { arrange, askersOf, holdOrder, lightOf, lineOf, putAfter, sameList, trimList } from "./arrange";

const row = (id: string, over: Partial<Session> = {}) =>
  ({ id, workspaceId: "w", kind: "terminal", name: id, status: "idle", updatedAt: 0, ...over }) as Session;

describe("lightOf", () => {
  it("asks for the person before anything else", () => {
    expect(lightOf(row("a", { status: "working", pendingConfirms: 1 }))).toBe("asks");
    expect(lightOf(row("a", { status: "needs-input" }))).toBe("asks");
  });

  it("is at work while a subagent waits for whoever started it, and asks only for what that one may not decide", () => {
    const child = (over: Partial<Session>) => lightOf(row("a", { kind: "child", parentId: "chat", ...over }));
    const asked = (asksOf?: "user" | "parent") => ({ status: "needs-input" as const, lastEvent: { kind: "approval" as const, at: 1, cursor: 1, ...(asksOf && { asksOf }) } });
    expect([child(asked()), child(asked("parent")), child(asked("user"))]).toEqual(["working", "working", "asks"]);
    expect([child({ pendingConfirms: 1 }), child({ status: "working", asksBrowser: true })]).toEqual(["asks", "asks"]);
    // One that was handed to the person is a chat of theirs.
    expect(child({ ...asked("parent"), launchedBy: "chat" })).toBe("asks");
  });

  it("is unread past what the person saw, and quiet once they saw it", () => {
    expect(lightOf(row("a", { cursor: 4, userSeen: 2 }))).toBe("unread");
    expect(lightOf(row("a", { cursor: 4, userSeen: 4 }))).toBeNull();
    expect(lightOf(row("a", { status: "done" }))).toBe("unread");
  });
});

describe("arrange", () => {
  it("keeps the bots' order and puts the session that moved last first", () => {
    const { bots, sessions } = arrange([row("b1", { kind: "bot", updatedAt: 1 }), row("s1", { updatedAt: 1 }), row("b2", { kind: "bot", updatedAt: 9 }), row("s2", { updatedAt: 5 })]);
    expect(bots).toEqual(["b1", "b2"]);
    expect(sessions).toEqual(["s2", "s1"]);
  });

  const asking = (asksOf: "user" | "parent"): Partial<Session> => ({ status: "needs-input", lastEvent: { kind: "approval", at: 1, cursor: 1, asksOf } });
  const line = (asksOf: "user" | "parent") => [row("chat", { status: "working" }), row("child", { kind: "child", parentId: "chat" }), row("grandchild", { kind: "child", parentId: "child", ...asking(asksOf) })];

  it("lights a chat for what its subagents need of the person, however deep, and gives them no row", () => {
    const { sessions, lights } = arrange(line("user"));
    expect(sessions).toEqual(["chat"]);
    expect(lights).toEqual({ chat: "asks" });
    expect(arrange(line("parent")).lights).toEqual({ chat: "working" });
  });

  it("knows who asks the person in a chat: itself first, and then who waits the longest", () => {
    const byId = (...rows: Session[]) => Object.fromEntries(rows.map((one) => [one.id, one]));
    expect(askersOf(byId(...line("user")), "chat")).toEqual(["grandchild"]);
    expect(askersOf(byId(...line("user")), "child")).toEqual([]);
    expect(askersOf(byId(...line("parent")), "chat")).toEqual([]);
    const child = (id: string, updatedAt: number) => row(id, { kind: "child", parentId: "chat", updatedAt, ...asking("user") });
    expect(askersOf(byId(child("late", 9), child("early", 2), row("chat", { status: "needs-input", updatedAt: 20 })), "chat")).toEqual(["chat", "early", "late"]);
  });

  it("leaves with its own light a subagent whose starter is gone: nobody else can answer it", () => {
    const orphan = row("orphan", { kind: "child", parentId: "gone", ...asking("parent") });
    expect(arrange([orphan]).lights).toEqual({ orphan: "asks" });
    expect(askersOf({ orphan }, "orphan")).toEqual(["orphan"]);
  });

  it("does not call a chat unread for a subagent's news, nor stopped because one failed", () => {
    const child = (status: Session["status"]) => row(`child ${status}`, { kind: "child", parentId: "chat", status });
    expect(arrange([row("chat"), child("done"), child("error")]).lights).toEqual({});
    expect(arrange([row("chat", { status: "working" }), child("error")]).lights).toEqual({ chat: "working" });
    expect(arrange([row("chat", { status: "error" }), child("working")]).lights).toEqual({ chat: "stopped" });
  });

  it("lists a session handed to the person, and a subagent whose starter is gone", () => {
    const { sessions } = arrange([row("chat"), row("given", { kind: "child", parentId: "chat", launchedBy: "chat" }), row("orphan", { kind: "child", parentId: "gone" })]);
    expect([...sessions].sort()).toEqual(["chat", "given", "orphan"]);
  });

  it("survives two sessions that name each other as parent", () => {
    expect(() => arrange([row("a", { kind: "child", parentId: "b" }), row("b", { kind: "child", parentId: "a" })])).not.toThrow();
  });
});

describe("lists", () => {
  it("hands back the held list when nothing changed", () => {
    const held = ["a", "b"];
    expect(sameList(held, ["a", "b"])).toBe(held);
    expect(sameList(held, ["b", "a"])).toEqual(["b", "a"]);
  });

  it("holds the order under the pointer: new last, gone out", () => {
    expect(holdOrder(["a", "b", "c"], ["d", "c", "a"])).toEqual(["a", "c", "d"]);
  });

  it("trims a long list but never what must show", () => {
    expect(trimList(["a", "b", "c", "d"], 2, (id) => id === "d")).toEqual(["a", "b", "d"]);
  });
});

it("puts one right after another, or first", () => {
  expect(putAfter(["a", "b", "c"], "a", "b")).toEqual(["b", "a", "c"]);
  expect(putAfter(["a", "b", "c"], "c", null)).toEqual(["c", "a", "b"]);
  expect(putAfter(["a", "b"], "new", "b")).toEqual(["a", "b", "new"]);
});

it("says under a bot's name what was last said, and by whom, and never what it is for", () => {
  const lastMessage = { text: "It is green", at: 1, from: "agent" as const };
  expect(lineOf(row("a", { description: "Watches the build", lastMessage }))).toBe("It is green");
  expect(lineOf(row("a", { description: "", lastMessage: { ...lastMessage, from: "user" } }))).toBe("You: It is green");
  expect(lineOf(row("a", { description: "Watches the build" }))).toBe("");
  const typed = "**ship** it, [@Lead](crew:b-1): `run` the ```sh npm test``` [notes](https://a.b)";
  expect(lineOf(row("a", { lastMessage: { text: typed, at: 1, from: "user" } }))).toBe("You: ship it, @Lead: run the npm test notes");
});
