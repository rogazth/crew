import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
const listeners = new Map<string, Set<(payload: unknown) => void>>();
const reconnects: Array<() => void> = [];

vi.mock("./client", () => ({
  client: {
    request,
    on: (event: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return () => set.delete(listener);
    },
    onReconnect: (hook: () => void) => {
      reconnects.push(hook);
      return () => {};
    },
    openStream: vi.fn(),
    writeStream: vi.fn(),
  },
}));

const notify = vi.fn();
vi.mock("./host", () => ({ notify: (...args: unknown[]) => notify(...args), dismissNotifications: vi.fn() }));
vi.mock("./notificationSound", () => ({ playSound: vi.fn() }));
vi.mock("./toasts", () => ({ showToast: vi.fn(), closeSessionToast: vi.fn() }));

const runtime = await import("./turnRuntime");
const notifications = await import("./notifications");
const transcript = await import("./transcript");

const bot = {
  id: "s1",
  workspaceId: "w1",
  kind: "bot" as const,
  name: "Planner",
  provider: "claude",
  model: "m",
  effort: "",
  providerSessionId: null,
  worktree: null,
  description: "",
  notifications: true,
  autonomy: "auto" as const,
  status: "idle" as const,
  createdAt: 0,
  updatedAt: 0,
};

/** What the daemon would broadcast when a session moves. */
function status(next: string, id = bot.id): void {
  emit("session-status", { sessionId: id, status: next, updatedAt: 1 });
}

function emit(event: string, payload: unknown): void {
  for (const listener of listeners.get(event) ?? []) listener(payload);
}

let focused = false;

/** The transcript store paints through window, and vitest runs this file in node. */
let frames: Array<() => void> = [];

beforeEach(async () => {
  frames = [];
  vi.stubGlobal("window", {
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    cancelAnimationFrame: () => {},
  });
  focused = false;
  vi.stubGlobal("document", { hasFocus: () => focused });
  request.mockReset();
  notify.mockReset();
  notify.mockResolvedValue("shown");
  notifications.resetNotifications();
  request.mockResolvedValue({ blocks: [], seq: 0, working: false, status: "idle" });
  await runtime.dispose(bot.id);
  runtime.setForeground(null);
  await runtime.reconcile([bot]);
});

describe("send", () => {
  it("does not start a second turn while one is running", async () => {
    request.mockResolvedValue({ blocks: [], fromPos: 0, toPos: 0, more: false, seq: 0, working: true, status: "working" });
    await transcript.load(bot.id);
    request.mockClear();

    expect(await runtime.send(bot, "/tmp", "hello")).toBe(false);
    expect(request).not.toHaveBeenCalledWith("turn_start", expect.anything());
  });

  // The socket dropping says nothing about whether the daemon got the turn.
  // The nonce is what makes asking again safe, so it has to be the same one.
  it("asks again with the same nonce when the socket dropped", async () => {
    const calls: unknown[] = [];
    request.mockImplementation((method: string, params: unknown) => {
      if (method !== "turn_start") return Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" });
      calls.push(params);
      if (calls.length === 1) return Promise.reject(new Error("Crew daemon is not reachable"));
      return Promise.resolve({ sessionId: bot.id });
    });
    const settled = runtime.send(bot, "/tmp", "hello");
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    status("idle");
    expect(await settled).toBe(true);
    const [first, second] = calls as Array<{ nonce: string } | undefined>;
    expect(second?.nonce).toBe(first?.nonce);
    expect(first?.nonce).toEqual(expect.any(String));
  });

  // What the transport throws for every call in flight when the socket closes.
  it("asks again when the socket closed under the call", async () => {
    const calls: unknown[] = [];
    request.mockImplementation((method: string, params: unknown) => {
      if (method !== "turn_start") return Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" });
      calls.push(params);
      if (calls.length === 1) return Promise.reject(Object.assign(new Error("That machine is offline"), { name: "EnvDown" }));
      return Promise.resolve({ sessionId: bot.id });
    });
    const settled = runtime.send(bot, "/tmp", "hello");
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    status("idle");
    expect(await settled).toBe(true);
    expect(transcript.read(bot.id).blocks.some((block) => block.text.includes("offline"))).toBe(false);
  });

  it("does not ask again when the daemon itself refused", async () => {
    let starts = 0;
    request.mockImplementation((method: string) => {
      if (method !== "turn_start") return Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" });
      starts += 1;
      return Promise.reject(new Error("Turn already running"));
    });
    expect(await runtime.send(bot, "/tmp", "hello")).toBe(false);
    expect(starts).toBe(1);
  });

  it("answers false when the turn ends in an error", async () => {
    request.mockImplementation((method: string) =>
      method === "turn_start"
        ? Promise.resolve({ sessionId: bot.id })
        : Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" }),
    );
    const settled = runtime.send(bot, "/tmp", "hello");
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith("turn_start", expect.anything()));
    status("error");
    expect(await settled).toBe(false);
  });

  // The composer keeps what was sent until this says the daemon has it: long before the turn ends.
  it("says the daemon took the turn as soon as it did, whatever the turn ends in", async () => {
    request.mockImplementation((method: string) =>
      method === "turn_start"
        ? Promise.resolve({ sessionId: bot.id })
        : Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" }),
    );
    const taken = vi.fn();
    const settled = runtime.send(bot, "/tmp", "hello", [], { taken });
    await vi.waitFor(() => expect(taken).toHaveBeenCalledWith(true));
    status("error");
    expect(await settled).toBe(false);
    expect(taken).toHaveBeenCalledTimes(1);
  });

  it("says the daemon did not take the turn when it refused it", async () => {
    request.mockImplementation((method: string) =>
      method === "turn_start"
        ? Promise.reject(new Error("no such session"))
        : Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" }),
    );
    const taken = vi.fn();
    expect(await runtime.send(bot, "/tmp", "hello", [], { taken })).toBe(false);
    expect(taken.mock.calls).toEqual([[false]]);
  });

  it("says the turn was not taken when one is already running", async () => {
    request.mockResolvedValue({ blocks: [], fromPos: 0, toPos: 0, more: false, seq: 0, working: true, status: "working" });
    await transcript.load(bot.id);
    const taken = vi.fn();
    expect(await runtime.send(bot, "/tmp", "hello", [], { taken })).toBe(false);
    expect(taken.mock.calls).toEqual([[false]]);
  });
});

describe("pass", () => {
  it("asks again with the same nonce when the socket closed under the call", async () => {
    const calls: Array<{ nonce?: string }> = [];
    request.mockImplementation((method: string, params: { nonce?: string }) => {
      if (method !== "turn_start") return Promise.resolve({ blocks: [], seq: 0, working: false, status: "idle" });
      calls.push(params);
      if (calls.length === 1) return Promise.reject(Object.assign(new Error("That machine is offline"), { name: "EnvDown" }));
      return Promise.resolve({ working: true });
    });
    expect(await runtime.pass(bot, "/tmp", "and this", [], "queue")).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.nonce).toBe(calls[0]?.nonce);
    expect(calls[0]?.nonce).toEqual(expect.any(String));
  });
});

describe("news of a session asking", () => {
  const apply = (event: unknown) => emit("transcript-apply", { sessionId: bot.id, seq: 1, event });
  const bodies = () => notify.mock.calls.map(([banner]) => (banner as { body: string }).body);
  const past = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => {
    notify.mockResolvedValue("shown");
    runtime.rememberSessions([bot]);
  });

  // The daemon sets the status first, on every provider; the cooldown would keep whichever came first.
  it("says what an approval wants, though needs-input came ahead of it", async () => {
    status("needs-input");
    apply({ type: "approval.requested", requestId: 1, name: "Bash", title: "npm run lint", input: null });
    await vi.waitFor(() => expect(bodies()).toEqual(["Wants to run: npm run lint"]), { timeout: 3000 });
    await past(400);
    expect(bodies()).toEqual(["Wants to run: npm run lint"]);
  });

  it("says what a question asks, though needs-input came ahead of it", async () => {
    status("needs-input");
    apply({ type: "question.requested", requestId: 1, questions: [{ question: "Which one?" }] });
    await vi.waitFor(() => expect(bodies()).toEqual(["Asks: Which one?"]), { timeout: 3000 });
  });

  // A window in the background paints nothing: the reply has to come from the blocks, not the last frame.
  it("says the reply of the turn that ended, though no frame painted it", async () => {
    await transcript.load(bot.id);
    let seq = 0;
    const turn = async (text: string) => {
      emit("transcript-apply", { sessionId: bot.id, seq: (seq += 1), event: { type: "message.delta", text } });
      emit("transcript-apply", { sessionId: bot.id, seq: (seq += 1), event: { type: "message.completed" } });
      status("done");
    };
    await turn("First reply");
    await vi.waitFor(() => expect(bodies()).toEqual(["First reply"]), { timeout: 3000 });
    notifications.resetNotifications();
    status("working");
    await turn("Second reply");
    await vi.waitFor(() => expect(bodies()).toEqual(["First reply", "Second reply"]), { timeout: 3000 });
    expect(frames.length).toBeGreaterThan(0);
  });

  // A bot may open with a separator or split its reply: the banner reads the words, never the `---`.
  it("never shows a bot's separator in the banner", async () => {
    await transcript.load(bot.id);
    emit("transcript-apply", { sessionId: bot.id, seq: 1, event: { type: "message.delta", text: "---\nFirst bubble.\n---\nSecond bubble." } });
    emit("transcript-apply", { sessionId: bot.id, seq: 2, event: { type: "message.completed" } });
    status("done");
    await vi.waitFor(() => expect(bodies()).toEqual(["First bubble."]), { timeout: 3000 });
  });

  // `NO_REPLY` is hidden and no reply: the banner never reads it (the turn ends `idle`, but a window
  // that missed the status still asks the blocks).
  it("never reads a quiet reply for the banner", async () => {
    await transcript.load(bot.id);
    emit("transcript-apply", { sessionId: bot.id, seq: 1, event: { type: "message.delta", text: "NO_REPLY" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 2, event: { type: "message.completed" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 3, event: { type: "reply.quiet" } });
    status("done");
    await past(500);
    expect(bodies()).toEqual([]);
  });

  // A quiet turn that ends where an earlier reply was `done` says nothing: that reply was announced already.
  it("announces nothing for a quiet turn, hidden or not yet marked, and reads neither for a banner", async () => {
    await transcript.load(bot.id);
    emit("transcript-apply", { sessionId: bot.id, seq: 1, event: { type: "message.delta", text: "Real reply" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 2, event: { type: "message.completed" } });
    status("done");
    await vi.waitFor(() => expect(bodies()).toEqual(["Real reply"]), { timeout: 3000 });
    status("working");
    emit("transcript-apply", { sessionId: bot.id, seq: 3, event: { type: "user.message", text: "check", hidden: true } });
    emit("transcript-apply", { sessionId: bot.id, seq: 4, event: { type: "message.delta", text: "NO_REPLY" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 5, event: { type: "message.completed" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 6, event: { type: "reply.quiet" } });
    status("done");
    await past(500);
    expect(bodies()).toEqual(["Real reply"]);
    // The marker the daemon never got to hide (a stopped or failed turn) is no reply either.
    notifications.resetNotifications();
    status("working");
    emit("transcript-apply", { sessionId: bot.id, seq: 7, event: { type: "user.message", text: "again", hidden: true } });
    emit("transcript-apply", { sessionId: bot.id, seq: 8, event: { type: "message.delta", text: "**NO_REPLY**" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 9, event: { type: "message.completed" } });
    status("done");
    await past(500);
    expect(bodies()).toEqual(["Real reply"]);
  });

  // A bot's `send_message` to the user is news when it is sent, not when the turn ends; the quiet end after it adds none.
  it("announces what a bot sent to the user at once, and nothing more when the turn ends quiet", async () => {
    await transcript.load(bot.id);
    status("working");
    emit("transcript-apply", { sessionId: bot.id, seq: 1, event: { type: "user.message", text: "count the files", hidden: true } });
    emit("transcript-apply", { sessionId: bot.id, seq: 2, event: { type: "message.sent", text: "Counting the files.\n---\nBack in a moment." } });
    await vi.waitFor(() => expect(bodies()).toEqual(["Counting the files."]), { timeout: 3000 });
    notifications.resetNotifications();
    emit("transcript-apply", { sessionId: bot.id, seq: 3, event: { type: "message.delta", text: "NO_REPLY" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 4, event: { type: "message.completed" } });
    emit("transcript-apply", { sessionId: bot.id, seq: 5, event: { type: "reply.quiet" } });
    status("done");
    await past(500);
    expect(bodies()).toEqual(["Counting the files."]);
    // The message stays in the chat: only the marker was hidden.
    const blocks = transcript.latestBlocks(bot.id);
    expect(blocks.find((block) => block.sent)?.hidden).toBeUndefined();
    expect(blocks.at(-1)?.hidden).toBe(true);
  });

  // The answer comes seconds after the opening line, inside the cooldown: it replaces that banner and is not dropped.
  it("announces the answer that follows a bot's opening line, in its place", async () => {
    await transcript.load(bot.id);
    status("working");
    emit("transcript-apply", { sessionId: bot.id, seq: 1, event: { type: "user.message", text: "count the files", hidden: true } });
    emit("transcript-apply", { sessionId: bot.id, seq: 2, event: { type: "message.sent", text: "Counting the files." } });
    await vi.waitFor(() => expect(bodies()).toEqual(["Counting the files."]), { timeout: 3000 });
    emit("transcript-apply", { sessionId: bot.id, seq: 3, event: { type: "message.delta", text: "42 files; the biggest is store.rs." } });
    emit("transcript-apply", { sessionId: bot.id, seq: 4, event: { type: "message.completed" } });
    status("done");
    await vi.waitFor(() => expect(bodies()).toEqual(["Counting the files.", "42 files; the biggest is store.rs."]), { timeout: 3000 });
  });

  // An orchestration: letters between agents are their own work. A session of the user's, like a bot, ends each
  // turn a letter woke with `NO_REPLY` until the task is done, and only its start and its report are news.
  it("announces an orchestrating session's report, and none of the quiet turns its letters woke", async () => {
    const shell = { ...bot, id: "s2", kind: "terminal" as const, name: "Shell" };
    runtime.rememberSessions([shell]);
    await transcript.load(shell.id);
    let seq = 0;
    const event = (e: unknown) => emit("transcript-apply", { sessionId: shell.id, seq: (seq += 1), event: e });
    status("working", shell.id);
    event({ type: "user.message", text: "Ask the three bots for their numbers and sum them." });
    event({ type: "message.delta", text: "Asking the three bots." });
    event({ type: "message.completed" });
    status("done", shell.id);
    await vi.waitFor(() => expect(bodies()).toEqual(["Asking the three bots."]), { timeout: 3000 });
    // Three letters back, each a turn that ends quiet: the row was left unread, and it stays as it was.
    for (const from of ["A", "B", "C"]) {
      notifications.resetNotifications();
      status("working", shell.id);
      event({ type: "user.message", text: `<message from="${from}">7</message>`, fromBot: { id: from, name: from }, letterId: `L-${from}` });
      event({ type: "message.delta", text: from === "B" ? "**NO_REPLY**" : "NO_REPLY" });
      event({ type: "message.completed" });
      if (from !== "B") event({ type: "reply.quiet" });
      status(from === "A" ? "idle" : "done", shell.id);
      await past(400);
    }
    expect(bodies()).toEqual(["Asking the three bots."]);
    // The last letter finishes the task: the report is news, though a letter woke the turn.
    notifications.resetNotifications();
    status("working", shell.id);
    event({ type: "user.message", text: "<result>9</result>", fromBot: { id: "C", name: "C" }, letterId: "L-C2" });
    event({ type: "message.delta", text: "The sum is 23." });
    event({ type: "message.completed" });
    status("done", shell.id);
    await vi.waitFor(() => expect(bodies()).toEqual(["Asking the three bots.", "The sum is 23."]), { timeout: 3000 });
  });

  // A subagent has no marker: its `NO_REPLY` is its result, which its parent reads, not news for the user.
  it("never announces a subagent's result to the user", async () => {
    const kid = { ...bot, id: "s3", kind: "child" as const, name: "Kid", parentId: "lead" };
    runtime.rememberSessions([kid]);
    await transcript.load(kid.id);
    emit("transcript-apply", { sessionId: kid.id, seq: 1, event: { type: "message.delta", text: "NO_REPLY" } });
    emit("transcript-apply", { sessionId: kid.id, seq: 2, event: { type: "message.completed" } });
    status("done", kid.id);
    await past(400);
    expect(bodies()).toEqual([]);
  });

  it("falls back to the vague line when nothing explains it", async () => {
    status("needs-input");
    await vi.waitFor(() => expect(bodies()).toEqual(["Needs your input"]), { timeout: 3000 });
  });

  it("never comes from a subagent: it answers to the session that started it", async () => {
    runtime.rememberSessions([{ ...bot, kind: "child" as const, parentId: "lead" }]);
    status("needs-input");
    apply({ type: "approval.requested", requestId: 1, name: "Bash", title: "npm run lint", input: null });
    status("done");
    status("error");
    await past(400);
    expect(bodies()).toEqual([]);
  });

  it("does not come from a letter between agents", async () => {
    apply({ type: "user.message", text: "Left 3 comments", fromBot: { id: "s2", name: "Reviewer", kind: "bot" } });
    await past(100);
    expect(bodies()).toEqual([]);
  });

  it("reaches the user from a subagent only through its parent, under its name, opening the subagent", async () => {
    const lead = { ...bot, id: "lead", name: "Lead" };
    runtime.rememberSessions([lead]);
    emit("user-asked", { sessionId: "lead", subagentId: "c1", kind: "approval", text: "Schema check wants to run: npm run db:migrate" });
    await vi.waitFor(() => expect(bodies()).toEqual(["Schema check wants to run: npm run db:migrate"]), { timeout: 3000 });
    const banner = notify.mock.calls[0]?.[0] as { title: string; target: { sessionId: string } };
    expect(banner.title).toBe("Lead");
    expect(banner.target.sessionId).toBe("c1");
    // Another subagent is news of its own, inside the same parent's cooldown.
    emit("user-asked", { sessionId: "lead", subagentId: "c2", kind: "question", text: "Docs pass asks: which one?" });
    await vi.waitFor(() => expect(bodies()).toHaveLength(2), { timeout: 3000 });
  });

  it("announces a card its own change waits on as an approval, under the bot's name", async () => {
    emit("user-asked", { sessionId: bot.id, subagentId: bot.id, kind: "confirm", text: "Wants to change its description" });
    await vi.waitFor(() => expect(bodies()).toEqual(["Wants to change its description"]), { timeout: 3000 });
    const banner = notify.mock.calls[0]?.[0] as { title: string; target: { sessionId: string } };
    expect(banner.title).toBe("Planner");
    expect(banner.target.sessionId).toBe(bot.id);
  });

  it("hears a subagent's turn when the user started it", async () => {
    const child = { ...bot, kind: "child" as const, parentId: "lead" };
    request.mockResolvedValue({ blocks: [], seq: 0, working: false, status: "idle" });
    void runtime.send(child, "/tmp", "carry on");
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    status("error");
    await vi.waitFor(() => expect(bodies()).toEqual(["Ran into an error"]), { timeout: 3000 });
    // Only that turn: the next one is its parent's again.
    notifications.resetNotifications();
    status("working");
    status("error");
    await past(100);
    expect(bodies()).toEqual(["Ran into an error"]);
  });

  it("says nothing if the session moved on first", async () => {
    status("needs-input");
    status("working");
    await past(400);
    expect(bodies()).toEqual([]);
  });
});

describe("the status the sidebar sees", () => {
  // A routine's card may wait for days: until it is answered the row says it needs the user.
  it("shows a bot with a change waiting on the user as needing input, until it is answered", () => {
    const seen: string[] = [];
    const off = runtime.onSessionPatch((_id, patch) => patch.status && seen.push(patch.status));
    status("idle");
    emit("session-updated", { session: { ...bot, pendingConfirms: 1 } });
    status("done");
    emit("session-updated", { session: { ...bot, pendingConfirms: 0 } });
    off();
    expect(seen).toEqual(["idle", "needs-input", "needs-input", "done"]);
  });

  it("shows a finished turn as done, so a closed tab is worth looking at", () => {
    const seen: string[] = [];
    const off = runtime.onSessionPatch((_id, patch) => patch.status && seen.push(patch.status));
    status("done");
    off();
    expect(seen).toEqual(["done"]);
  });

  // The user is already looking at it; a badge for something they watched
  // happen is noise.
  it("shows it as idle when it is the chat on screen", () => {
    runtime.setForeground(bot.id);
    const seen: string[] = [];
    const off = runtime.onSessionPatch((_id, patch) => patch.status && seen.push(patch.status));
    status("done");
    off();
    expect(seen).toEqual(["idle"]);
  });

  it("clears the flag when the reader finally opens the chat", () => {
    status("done");
    const seen: string[] = [];
    const off = runtime.onSessionPatch((_id, patch) => patch.status && seen.push(patch.status));
    runtime.setForeground(bot.id);
    off();
    expect(seen).toEqual(["idle"]);
  });

  // A failure is news like a finished turn: it does not stay on the row for good.
  it("clears a failure when the reader opens the chat", () => {
    status("error");
    const seen: string[] = [];
    const off = runtime.onSessionPatch((_id, patch) => patch.status && seen.push(patch.status));
    runtime.setForeground(bot.id);
    off();
    expect(seen).toEqual(["idle"]);
    expect(request).toHaveBeenCalledWith("session_mark_read", { id: bot.id });
  });

  // The turn ended while the socket was down, and its event went with it.
  it("catches up on a turn that ended during a reconnect", async () => {
    status("working");
    request.mockImplementation((method: string) =>
      Promise.resolve(
        method === "session_get"
          ? { ...bot, status: "done", updatedAt: 5 }
          : { blocks: [], seq: 0, working: false, status: "done" },
      ),
    );
    const seen: string[] = [];
    const off = runtime.onSessionPatch((_id, patch) => patch.status && seen.push(patch.status));
    for (const hook of reconnects) hook();
    await vi.waitFor(() => expect(seen).toEqual(["done"]));
    off();
  });
});

describe("answering a card", () => {
  // The card was settled while the socket was down: the daemon says nothing waits, and the chat is read again.
  it.each([
    ["an approval", () => runtime.respond(bot, 3, "allow"), "turn_respond"],
    ["a question", () => runtime.answer(bot, 3, null), "turn_answer"],
  ])("reads the chat again when the daemon refuses %s", async (_what, act, method) => {
    request.mockImplementation((called: string) =>
      called === method
        ? Promise.reject(new Error("No approval is waiting"))
        : Promise.resolve(called === "session_get" ? { ...bot, status: "idle" } : { blocks: [], seq: 0, working: false, status: "idle" }),
    );
    act();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith("transcript_tail", expect.objectContaining({ sessionId: bot.id })));
    expect(request).toHaveBeenCalledWith("session_get", expect.anything());
  });
});
