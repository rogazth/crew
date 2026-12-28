import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../lib/types";

type Asked = { env: string; answer: (list: Session[]) => void };
const fake = vi.hoisted(() => ({
  on: new Map<string, (payload: unknown, env: string) => void>(),
  up: new Set<string>(),
  envs: ["local"] as string[],
  kept: {} as Record<string, unknown[]>,
  asked: [] as unknown[],
  sent: [] as unknown[],
  links: () => {},
  connected: (_env: string) => {},
}));

vi.mock("../lib/client", () => ({
  client: {
    on: (event: string, listener: (payload: unknown, env: string) => void) => fake.on.set(event, listener),
    request: (method: string, params: object, env: string) => {
      if (method === "session_list") return new Promise((answer) => fake.asked.push({ env, answer }));
      if (method !== "state_get") fake.sent.push([method, env, params]);
      return Promise.resolve(null);
    },
  },
}));
vi.mock("../lib/client/registry", () => ({
  LOCAL: "local",
  envsOf: () => fake.envs,
  everyoneListed: () => fake.envs.every((env) => fake.up.has(env)),
  keptSessions: (env: string) => fake.kept[env] ?? [],
  linkOf: (env: string) => ({ status: fake.up.has(env) ? "online" : "offline", mismatch: false }),
  newIdOf: () => null,
  onConnected: (hook: (env: string) => void) => (fake.connected = hook),
  subscribeLinks: (hook: () => void) => (fake.links = hook),
}));

const row = (id: string, over: Partial<Session> = {}) => ({ id, workspaceId: "w", kind: "bot", name: id, status: "idle", updatedAt: 0, ...over }) as Session;

let sessions: typeof import("./sessions");
const say = (event: string, payload: unknown, env = "local") => fake.on.get(event)!(payload, env);
const settle = () => vi.advanceTimersByTimeAsync(200);
const answer = async (env: string, ...list: Session[]) => {
  const at = (fake.asked as Asked[]).findIndex((one) => one.env === env);
  (fake.asked as Asked[]).splice(at, 1)[0]!.answer(list);
  await settle();
};
const bots = () => sessions.useSessions.getState().lists.w?.bots;
const status = (id: string) => sessions.useSessions.getState().rows[id]?.status;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(fake, { envs: ["local"], up: new Set(["local"]), kept: {}, asked: [], sent: [] });
  sessions = await import("./sessions");
  sessions.startSessions();
});

describe("one machine", () => {
  it("drops a session deleted while the link was down, one made after the last list too", async () => {
    const gone = vi.fn();
    sessions.onSessionsGone(gone);
    sessions.watchSessions("w");
    await answer("local", row("a"));
    say("session-created", { session: row("b") });
    expect(bots()).toEqual(["a", "b"]);
    fake.connected("local");
    await answer("local", row("a"));
    expect(bots()).toEqual(["a"]);
    expect([...gone.mock.calls[0]![0]]).toEqual(["b"]);
  });

  it("keeps what was said while a list was on its way over an older answer", async () => {
    sessions.watchSessions("w");
    say("session-created", { session: row("new") });
    say("session-status", { sessionId: "a", status: "working", updatedAt: 5 });
    say("sessions-deleted", { ids: ["dead"] });
    await answer("local", row("a"), row("dead"));
    expect(bots()).toEqual(["a", "new"]);
    expect(status("a")).toBe("working");
  });

  it("keeps the step a subagent is at, and leaves the other rows and the lists as they were", async () => {
    sessions.watchSessions("w");
    await answer("local", row("a"), row("b"));
    const [other, list] = [sessions.useSessions.getState().rows.b, bots()];
    const turn = { startedAt: 3 };
    say("session-turn", { sessionId: "a", turn });
    await settle();
    expect(sessions.useSessions.getState().rows.a!.turn).toEqual(turn);
    expect(sessions.useSessions.getState().rows.b).toBe(other);
    expect(bots()).toEqual(list);
    say("session-turn", { sessionId: "a", turn: null });
    await settle();
    expect(sessions.useSessions.getState().rows.a!.turn).toBeNull();
  });

  it("takes the daemon's new order", async () => {
    sessions.watchSessions("w");
    await answer("local", row("a"), row("b"));
    fake.connected("local");
    await answer("local", row("b"), row("a"));
    expect(bots()).toEqual(["b", "a"]);
  });

  it("puts the bots in order at once, and then shows what the daemon kept", async () => {
    sessions.watchSessions("w");
    await answer("local", row("a"), row("t", { kind: "terminal" }), row("b"));
    void sessions.orderBots("w", ["b", "a"]);
    expect(bots()).toEqual(["b", "a"]);
    expect(fake.sent).toEqual([["session_reorder", "local", { ids: ["b", "a"] }]]);
    await settle();
    await answer("local", row("a"), row("b"));
    expect(bots()).toEqual(["a", "b"]);
  });

  it("says what there is once it is all known", async () => {
    const whole = vi.fn();
    sessions.onSessionsWhole(whole);
    sessions.watchSessions("w");
    await answer("local", row("a"));
    expect(whole).toHaveBeenCalledWith("w", new Set(["a"]));
  });
});

describe("several machines", () => {
  beforeEach(() => Object.assign(fake, { envs: ["local", "m1", "m2"], kept: { m1: [row("x", { status: "working" })], m2: [row("y")] } }));

  it("shows what each one that is off had", async () => {
    sessions.watchSessions("w");
    await answer("local", row("a"));
    expect(bots()).toEqual(["a", "x", "y"]);
  });

  it("keeps the machines' order whoever answers first", async () => {
    fake.up = new Set(["local", "m1", "m2"]);
    sessions.watchSessions("w");
    await answer("m2", row("y"));
    await answer("m1", row("x"));
    await answer("local", row("a"));
    expect(bots()).toEqual(["a", "x", "y"]);
  });

  it("does not put back an old status when a machine drops, and says nothing is whole", async () => {
    const whole = vi.fn();
    sessions.onSessionsWhole(whole);
    fake.up = new Set(["local", "m1"]);
    sessions.watchSessions("w");
    await answer("local");
    await answer("m1", row("x", { status: "working" }));
    say("session-status", { sessionId: "x", status: "done", updatedAt: 9 }, "m1");
    await settle();
    fake.up.delete("m1");
    fake.links();
    await settle();
    expect(status("x")).toBe("done");
    expect(whole).not.toHaveBeenCalled();
  });

  it("puts the bots of several in one order: each keeps its own, and this machine the whole", async () => {
    fake.up = new Set(["local", "m1"]);
    fake.envs = ["local", "m1"];
    sessions.watchSessions("w");
    await answer("local", row("a"), row("b"));
    await answer("m1", row("x"), row("y"));
    void sessions.orderBots("w", ["y", "a", "x", "b"]);
    expect(bots()).toEqual(["y", "a", "x", "b"]);
    expect(fake.sent).toEqual([
      ["session_reorder", "local", { ids: ["a", "b"] }],
      ["session_reorder", "m1", { ids: ["y", "x"] }],
      ["state_set", undefined, { key: "session_order:w", value: '["y","a","x","b"]' }],
    ]);
    await settle();
    await answer("local", row("a"), row("b"));
    await answer("m1", row("y"), row("x"));
    expect(bots()).toEqual(["y", "a", "x", "b"]);
  });
});

describe("a session nothing was said in", () => {
  const empty = (id: string, over: Partial<Session> = {}) => row(id, { kind: "terminal", name: "New session", ...over });
  const listed = () => sessions.useSessions.getState().lists.w?.sessions;
  const unsaid = { workspaceId: "w", envId: "local", worktree: null, choice: {} as never, guess: false, made: true, listed: false };
  let mine: typeof import("./unsaid");
  beforeEach(async () => {
    mine = await import("./unsaid");
    sessions.watchSessions("w");
    await answer("local", empty("old"));
  });

  it("is on no list until it is said something in, or kept with something written", () => {
    mine.keepUnsaid("n", unsaid);
    say("session-created", { session: empty("n") });
    expect(listed()).toEqual(["old"]);
    expect(sessions.useSessions.getState().rows.n).toBeDefined();
    mine.changeUnsaid("n", { listed: true });
    expect(listed()).toContain("n");
    mine.changeUnsaid("n", { listed: false });
    expect(listed()).toEqual(["old"]);
    mine.forgetUnsaid("n");
    expect(listed()).toContain("n");
  });

  it("is not listed either while it is being made, when nobody knows yet whose it is, and what was there stays", () => {
    const answered = mine.awaitOne("w", "local", "New session");
    say("session-created", { session: empty("n") });
    expect(listed()).toEqual(["old"]);
    answered();
    sessions.relist(["w"]);
    expect(listed()).toContain("n");
  });

  it("is said to be lost when its machine no longer has it, and it stays on screen meanwhile", async () => {
    const [lost, gone, whole] = [vi.fn(), vi.fn(), vi.fn()];
    sessions.onSessionsLost(lost);
    sessions.onSessionsGone(gone);
    sessions.onSessionsWhole(whole);
    mine.keepUnsaid("n", unsaid);
    mine.keepUnsaid("making", { ...unsaid, made: false });
    say("session-created", { session: empty("n") });
    fake.connected("local");
    await answer("local", empty("old"));
    expect(lost).toHaveBeenCalledExactlyOnceWith(["n"]);
    expect(gone).not.toHaveBeenCalled();
    expect(sessions.useSessions.getState().rows.n).toBeDefined();
    expect([...(whole.mock.lastCall![1] as Set<string>)]).toEqual(["old", "n", "making"]);
  });
});
