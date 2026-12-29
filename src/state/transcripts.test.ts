import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Block, HarnessEvent, MessagePage } from "../lib/protocol";

type Asked = { params: { sessionId: string; limit: number; beforePos?: number; steps?: boolean; maxBytes?: number }; answer: (page: MessagePage) => void; fail: () => void };
const fake = vi.hoisted(() => ({
  on: new Map<string, (payload: unknown, env: string) => void>(),
  asked: [] as unknown[],
  frames: [] as (() => void)[],
  connected: (_env: string) => {},
  closed: (_workspaceId: string, _key: string) => {},
  env: "local",
  kinds: {} as Record<string, string>,
}));

vi.mock("../lib/client", () => ({
  client: {
    on: (event: string, listener: (payload: unknown, env: string) => void) => fake.on.set(event, listener),
    request: (_method: string, params: object) => new Promise((answer, fail) => fake.asked.push({ params, answer, fail: () => fail(new Error("off")) })),
  },
}));
vi.mock("../lib/client/registry", () => ({ envOfSession: () => fake.env, onConnected: (hook: (env: string) => void) => (fake.connected = hook) }));
vi.mock("./tabs", () => ({ sessionTab: (id: string) => ({ key: `session:${id}` }), onTabClosed: (hook: typeof fake.closed) => (fake.closed = hook) }));
vi.mock("./sessions", () => ({
  onSessionsGone: () => {},
  useSessions: { getState: () => ({ rows: new Proxy({}, { get: (_, id: string) => ({ kind: fake.kinds[id] ?? "terminal" }) }) }) },
}));

const said = (text: string, more: Partial<Block> = {}): Block => ({ id: text, role: "assistant", text, at: 1, ...more });
const ran = (id: string): Block => ({ id, role: "tool", text: id, at: 1, tool: { callId: id, name: "Bash", title: id, status: "completed" } });
const page = (blocks: Block[], seq: number, more: Partial<MessagePage> = {}): MessagePage => {
  const fromPos = blocks.length ? (more.fromPos ?? 1) : 0;
  return { blocks, toPos: blocks.length ? fromPos + blocks.length - 1 : 0, more: fromPos > 1, working: false, status: "idle", seq, ...more, fromPos };
};

let chats: typeof import("./transcripts");
const asked = () => fake.asked as Asked[];
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  for (const frame of fake.frames.splice(0)) frame();
  await vi.advanceTimersByTimeAsync(0);
};
const answer = async (next: MessagePage) => {
  asked().shift()!.answer(next);
  await settle();
};
const hear = (seq: number, event: HarnessEvent, sessionId = "s") => fake.on.get("transcript-apply")!({ sessionId, seq, event }, "local");
const delta = (text: string): HarnessEvent => ({ type: "message.delta", text });
const chat = (id = "s") => chats.chatOf(id);
const texts = (id = "s") => chat(id).rows.map((row) => chat(id).blocks.get(row)!.text);
const open = async (first: MessagePage, id = "s") => {
  const close = chats.openChat(id);
  await answer(first);
  return close;
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(fake, { asked: [], frames: [], env: "local", kinds: {} });
  vi.stubGlobal("requestAnimationFrame", (frame: () => void) => fake.frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", (at: number) => (fake.frames[at - 1] = () => {}));
  chats = await import("./transcripts");
});

describe("opening", () => {
  it("shows the newest page, and reads it once however many have it open", async () => {
    await open(page([said("hello")], 4));
    chats.openChat("s");
    expect(chat()).toMatchObject({ status: "ready", more: false });
    expect(texts()).toEqual(["hello"]);
    expect(asked()).toHaveLength(0);
  });

  it("shows the end of a long run of calls at once, as one line that stays the same while its beginning comes", async () => {
    chats.openChat("s");
    await answer(page([ran("8"), ran("9")], 1, { fromPos: 8 }));
    expect(chat()).toMatchObject({ status: "ready", rows: ["8"] });
    expect(chat().row.get("8")).toMatchObject({ cut: true, steps: ["8", "9"] });
    void chats.loadOlder("s");
    await answer(page([ran("6"), ran("7")], 1, { fromPos: 6 }));
    expect(chat().row.get("8")).toMatchObject({ cut: true, steps: ["6", "7", "8", "9"] });
    await answer(page([said("go", { role: "user" }), ran("5")], 1, { fromPos: 4 }));
    expect(chat().rows).toEqual(["go", "8"]);
    expect(chat().row.get("8")).toMatchObject({ kind: "work", cut: false, steps: ["5", "6", "7", "8", "9"] });
    expect(asked()).toHaveLength(0);
    // And from then on.
    hear(2, delta("done"));
    await settle();
    expect(chat().rows.slice(0, 2)).toEqual(["go", "8"]);
  });

  it("goes further back before it shows, when nothing of the page is drawn", async () => {
    fake.kinds.s = "bot";
    chats.openChat("s");
    await answer(page([ran("9"), said("NO_REPLY")], 1, { fromPos: 9 }));
    expect(chat().status).toBe("loading");
    expect(asked()[0]!.params).toMatchObject({ beforePos: 9 });
    await answer(page([said("hi", { role: "user" }), said("hello"), said("a letter", { role: "user", fromBot: { id: "b", name: "B" } }), ran("8")], 1, { fromPos: 5 }));
    expect(chat().status).toBe("ready");
    expect(texts()).toEqual(["hi", "hello", "a letter"]);
  });

  it("tells who can wait when the ones that are open are read, or that they take too long", async () => {
    const read = vi.fn();
    void chats.chatsRead(1000).then(read);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    chats.openChat("s");
    void chats.chatsRead(1000).then(read);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    await answer(page([said("hello")], 4));
    expect(read).toHaveBeenCalledTimes(2);
    chats.openChat("other");
    void chats.chatsRead(1000).then(read);
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("asks for little, and for more once there is something to keep", async () => {
    await open(page([said("one")], 1, { fromPos: 41 }));
    chats.openChat("other");
    const first = asked().shift()!.params.limit;
    fake.connected("local");
    expect(asked()[0]!.params.limit).toBeGreaterThan(first);
  });

  it("says when it could not, and tries again", async () => {
    chats.openChat("s");
    asked().shift()!.fail();
    await settle();
    expect(chat().status).toBe("failed");
    await vi.advanceTimersByTimeAsync(1000);
    await answer(page([said("back")], 3));
    expect(texts()).toEqual(["back"]);
  });

  it("asks less and less often while it can't be read, whatever is said meanwhile, and at once when told to", async () => {
    chats.openChat("s");
    let asks = 0;
    for (let second = 1; second <= 60; second += 1) {
      for (const ask of asked().splice(0)) {
        asks += 1;
        ask.fail();
      }
      await settle();
      hear(second, delta("x"));
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(asks).toBe(6);
    expect(chat().status).toBe("failed");
    expect(asked()).toHaveLength(0);
    chats.reloadChat("s");
    expect(asked()).toHaveLength(1);
    await answer(page([said("back")], 61));
    expect(texts()).toEqual(["back"]);
  });

  it("reads it again when the chat turns out to be on another machine", async () => {
    (await open(page([], 0)))();
    fake.env = "falcon";
    await open(page([said("from there")], 40));
    expect(texts()).toEqual(["from there"]);
  });
});

describe("what happens while it is open", () => {
  it("lands once a frame, and draws again only the block that grew", async () => {
    await open(page([said("one"), said("two")], 7));
    hear(8, delta("he"));
    await settle();
    const { rows } = chat();
    const row = chat().row.get(rows[2]!);
    const one = chat().blocks.get("one");
    hear(9, delta("ll"));
    hear(10, delta("o"));
    expect(chat().blocks.get(rows[2]!)!.text).toBe("he");
    await settle();
    expect(texts()).toEqual(["one", "two", "hello"]);
    expect(chat().rows).toBe(rows);
    expect(chat().row.get(rows[2]!)).toBe(row);
    expect(chat().blocks.get("one")).toBe(one);
  });

  it("keeps what comes while the page is on its way, without saying twice what the page has", async () => {
    chats.openChat("s");
    hear(8, delta("in the page"));
    hear(9, delta(" and more"));
    await answer(page([said("in the page", { streaming: true })], 8));
    expect(texts()).toEqual(["in the page and more"]);
    expect(asked()).toHaveLength(0);
  });

  it("reads the page again when something was lost, and what was drawn stays the same", async () => {
    await open(page([said("one")], 7));
    hear(8, delta("two"));
    await settle();
    const live = chat().rows[1]!;
    hear(10, delta("lost before it"));
    expect(asked()).toHaveLength(1);
    await answer(page([said("one"), said("two, whole", { id: "daemon's" })], 12));
    expect(texts()).toEqual(["one", "two, whole"]);
    expect(chat().rows[1]).toBe(live);
    hear(13, { type: "user.message", text: "three" });
    await settle();
    expect(texts()).toHaveLength(3);
  });

  it("knows how long a call took, and says the same when it is read again", async () => {
    await open(page([], 0));
    hear(1, { type: "tool.started", callId: "c", name: "Bash", title: "ls" });
    await vi.advanceTimersByTimeAsync(3000);
    hear(2, { type: "tool.updated", callId: "c", status: "completed" });
    await settle();
    const call = () => chat().blocks.get(chat().rows[0]!)!;
    expect(call().tool!.durationMs).toBe(3000);
    const held = call();
    fake.connected("local");
    await answer(page([{ ...held, id: "daemon's", tool: { ...held.tool!, durationMs: 2991 } }], 2));
    expect(call()).toBe(held);
  });

  it("has stopped when its turn ended while the page was on its way", async () => {
    chats.openChat("s");
    const say = (status: string) => fake.on.get("session-status")!({ sessionId: "s", status, updatedAt: 1 }, "local");
    say("working");
    say("idle");
    await answer(page([said("done")], 1, { working: true }));
    expect(chat()).toMatchObject({ working: false, silent: false });
    fake.connected("local");
    await answer(page([said("done"), said("again", { role: "user" })], 2, { working: true }));
    expect(chat().working).toBe(true);
  });

  it("says it works when no row does", async () => {
    await open(page([said("a", { role: "user" })], 1));
    fake.on.get("session-status")!({ sessionId: "s", status: "working", updatedAt: 1 }, "local");
    await settle();
    expect(chat()).toMatchObject({ working: true, silent: true });
    hear(2, delta("I"));
    await settle();
    expect(chat().silent).toBe(false);
    hear(3, { type: "tool.started", callId: "c", name: "Bash", title: "ls" });
    await settle();
    expect(chat().silent).toBe(false);
    expect(chat().row.get(chat().rows.at(-1)!)).toMatchObject({ kind: "work", live: true });
  });
});

describe("older messages", () => {
  const recent = () => page([said("recent")], 3, { fromPos: 41 });

  it("go before the ones in hand, asked for once", async () => {
    await open(recent());
    void chats.loadOlder("s");
    void chats.loadOlder("s");
    expect(asked()).toHaveLength(1);
    expect(asked()[0]!.params).toMatchObject({ beforePos: 41 });
    await answer(page([said("older")], 3, { fromPos: 40, more: false }));
    expect(texts()).toEqual(["older", "recent"]);
    void chats.loadOlder("s");
    expect(asked()).toHaveLength(0);
  });

  it("come by weight, and those around a message by number: a page cut there would leave a hole", async () => {
    chats.openChat("s");
    expect(asked()[0]!.params).toMatchObject({ steps: false, maxBytes: 256 * 1024 });
    await answer(page([said("recent")], 3, { fromPos: 900 }));
    void chats.loadOlder("s");
    expect(asked()[0]!.params).toMatchObject({ steps: false, maxBytes: 256 * 1024 });
    await answer(page([said("older")], 3, { fromPos: 899 }));
    chats.showMessage("s", 100);
    expect(asked()[0]!.params).toMatchObject({ steps: false });
    expect(asked()[0]!.params.maxBytes).toBeUndefined();
  });

  it("are read until there is another row: a run of calls is all in one", async () => {
    await open(page([said("status?", { role: "user" })], 1, { fromPos: 401 }));
    void chats.loadOlder("s");
    await answer(page([ran("b")], 1, { fromPos: 301 }));
    const { rows } = chat();
    await answer(page([ran("a")], 1, { fromPos: 101 }));
    expect(chat().rows).toBe(rows);
    void chats.loadOlder("s");
    expect(asked()).toHaveLength(1);
    await answer(page([said("early"), ran("0")], 1, { fromPos: 60 }));
    expect(texts()).toEqual(["early", "0", "status?"]);
    expect(asked()).toHaveLength(0);
  });

  it("are asked for again when they did not come", async () => {
    await open(recent());
    void chats.loadOlder("s");
    asked().shift()!.fail();
    await settle();
    expect(asked()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    await answer(page([said("older")], 3, { fromPos: 40, more: true }));
    expect(texts()).toEqual(["older", "recent"]);
  });

  it("stop with the chat, and go on when it is open again", async () => {
    const close = await open(page([said("status?", { role: "user" })], 1, { fromPos: 401 }));
    void chats.loadOlder("s");
    close();
    await answer(page([ran("b")], 1, { fromPos: 301 }));
    expect(asked()).toHaveLength(0);
    chats.openChat("s");
    void chats.loadOlder("s");
    await answer(page([said("early")], 1, { fromPos: 60 }));
    expect(texts()).toEqual(["early", "b", "status?"]);
  });

  it("stay when the newest page is read again", async () => {
    await open(recent());
    void chats.loadOlder("s");
    await answer(page([said("older")], 3, { fromPos: 40, more: true }));
    fake.connected("local");
    await answer(page([said("recent"), said("new")], 9, { fromPos: 41, more: true }));
    expect(texts()).toEqual(["older", "recent", "new"]);
    expect(chat().more).toBe(true);
  });

  it("go when the newest page no longer touches them", async () => {
    await open(recent());
    fake.connected("local");
    await answer(page([said("much later")], 9, { fromPos: 500 }));
    expect(texts()).toEqual(["much later"]);
  });
});

describe("opening at a message", () => {
  /** A chat of 1000: at every tenth place the person asks, and what comes after is the answer. */
  const all = Array.from({ length: 1000 }, (_, at) => said(`${at + 1}`, at % 10 ? {} : { role: "user" }));
  const reply = async () => {
    const { params, answer } = asked().shift()!;
    const end = Math.min(all.length, (params.beforePos ?? all.length + 1) - 1);
    answer(page(all.slice(Math.max(0, end - params.limit), end), 5, { fromPos: Math.max(0, end - params.limit) + 1 }));
    await settle();
  };
  const ends = () => [texts().at(0), texts().at(-1)];

  it("reads the pages around it, and nothing in between", async () => {
    chats.showMessage("s", 305);
    chats.openChat("s");
    await reply();
    expect(chat().status).toBe("loading");
    await reply();
    expect(asked()).toHaveLength(0);
    expect(chat()).toMatchObject({ status: "ready", more: true, later: true, visit: 1, found: { row: "305", block: "305" } });
    // From the first thing said to the last row that is sure to be whole.
    expect(ends()).toEqual(["206", "404"]);
    expect(chats.placeOf("s")).toEqual({ row: "305", offset: null });
    await vi.advanceTimersByTimeAsync(3000);
    expect(chat().found).toBeNull();
  });

  it("goes on at both ends without a hole, and what is written meanwhile waits at the end", async () => {
    chats.openChat("s");
    await reply();
    chats.showMessage("s", 765);
    await reply();
    expect(ends()).toEqual(["666", "864"]);
    hear(6, delta("new"));
    await settle();
    expect(ends()).toEqual(["666", "864"]);
    void chats.loadOlder("s");
    await reply();
    void chats.loadNewer("s");
    void chats.loadNewer("s");
    expect(asked()).toHaveLength(1);
    await reply();
    expect(chat()).toMatchObject({ later: false, visit: 1 });
    expect(texts()).toEqual([...all.slice(565).map(({ text }) => text), "new"]);
    void chats.loadNewer("s");
    expect(asked()).toHaveLength(0);
  });

  it("goes at once to one that is here, and reads on when a page did not come", async () => {
    chats.openChat("s");
    await reply();
    chats.showMessage("s", 980);
    await settle();
    expect(chat()).toMatchObject({ later: false, found: { row: "980" } });
    expect(asked()).toHaveLength(0);
    chats.showMessage("s", 5);
    asked().shift()!.fail();
    await vi.advanceTimersByTimeAsync(1000);
    await reply();
    expect(chat().found).toMatchObject({ row: "5" });
    void chats.loadNewer("s");
    asked().shift()!.fail();
    await vi.advanceTimersByTimeAsync(1000);
    await reply();
    expect(ends()).toEqual(["1", "204"]);
  });

  it("goes back to the end, also when the message never came", async () => {
    chats.openChat("s");
    await reply();
    chats.showMessage("s", 305);
    await reply();
    chats.showEnd("s");
    expect(chat()).toMatchObject({ later: false, visit: 2 });
    expect(ends()).toEqual(["961", "1000"]);
    expect(chats.placeOf("s")).toBeNull();
    chats.showMessage("s", 305);
    for (let at = 0; at < 3; at += 1) {
      asked().shift()!.fail();
      await vi.advanceTimersByTimeAsync(5000);
    }
    expect(asked()).toHaveLength(0);
    expect(chat()).toMatchObject({ status: "ready", visit: 2 });
  });

  it("goes to the last one that was asked for", async () => {
    chats.openChat("s");
    await reply();
    chats.showMessage("s", 305);
    chats.showMessage("s", 505);
    await reply();
    await reply();
    expect(chat()).toMatchObject({ visit: 1, found: { row: "505" } });
  });

  it("still goes there when it is drawn anew on the way, and not when it was closed", async () => {
    chats.showMessage("s", 305);
    chats.openChat("s")();
    const close = chats.openChat("s");
    await reply();
    await reply();
    expect(asked()).toHaveLength(1);
    close();
    await settle();
    chats.openChat("s");
    // The one it was going to comes late.
    await reply();
    await reply();
    expect(chat()).toMatchObject({ status: "ready", later: false, found: null });
    expect(ends()).toEqual(["961", "1000"]);
  });

  it("finds the line it is inside", async () => {
    await open(page([said("go", { role: "user" }), ran("a"), ran("b"), said("done")], 1));
    chats.showMessage("s", 3);
    await settle();
    expect(chat().found).toEqual({ row: "a", block: "b" });
    expect(chats.wasFoundIn("s", "a")).toBe(true);
  });
});

describe("a confirmation from before the page", () => {
  const card = said("Confirm it", { id: "card", role: "system", confirm: { id: "c1", kind: "description", action: "set", state: "pending" } as never });

  it("is at the foot until it is answered", async () => {
    await open(page([said("last")], 9, { fromPos: 300, waiting: [card] }));
    expect(chat().rows).toEqual(["last", "card"]);
    hear(10, { type: "confirm.resolved", confirmId: "c1", state: "applied", text: "Done" } as HarnessEvent);
    await settle();
    expect(chat().rows).toEqual(["last"]);
  });

  it("is drawn once with what was asked for a subagent, whatever its id", async () => {
    const forMate = (id: string, requestId: number) => said("Run it", { id, role: "approval", approval: { requestId, name: "Bash", subagent: { id: "k", name: "Scout" } } as never });
    await open(page([said("go", { role: "user" }), forMate("here", 8), said("last")], 9, { fromPos: 300, waiting: [forMate("page", 8), forMate("older", 7)] }));
    expect(chat().rows).toEqual(["go", "here", "last", "older"]);
    hear(10, { type: "approval.resolved", requestId: 7, decision: "allow" });
    await settle();
    expect(chat().rows).toEqual(["go", "here", "last"]);
  });
});

describe("a machine that goes and comes back", () => {
  it("leaves what was read on screen, and catches up", async () => {
    await open(page([said("kept")], 1));
    fake.connected("local");
    asked().shift()!.fail();
    await settle();
    expect(texts()).toEqual(["kept"]);
    expect(chat().status).toBe("ready");
    fake.connected("local");
    await answer(page([said("kept"), said("missed")], 1));
    expect(texts()).toEqual(["kept", "missed"]);
  });
});

describe("a chat that may be opened", () => {
  it("is there when it is, and nothing of it is kept when it is not", async () => {
    const letGo = chats.readAhead("s");
    await answer(page([said("hello")], 1));
    chats.openChat("s");
    letGo();
    await settle();
    expect(asked()).toHaveLength(0);
    expect(texts()).toEqual(["hello"]);

    const passed = chats.readAhead("t");
    await answer(page([said("not this one")], 1));
    passed();
    await settle();
    expect(chat("t")).toMatchObject({ status: "loading", rows: [] });
  });

  it("is kept when it was opened, also when it closes right as it is let go of", async () => {
    const letGo = chats.readAhead("s");
    const close = await open(page([said("hello")], 1));
    letGo();
    close();
    await settle();
    expect(texts()).toEqual(["hello"]);
  });

  it("is not read again when it is held already", async () => {
    (await open(page([said("hello")], 1)))();
    chats.readAhead("s")();
    await settle();
    expect(asked()).toHaveLength(0);
    expect(texts()).toEqual(["hello"]);
  });
});

describe("a chat that was closed", () => {
  it("goes on being heard, and opens as it is now, where it was", async () => {
    (await open(page([said("one")], 1)))();
    chats.keepPlace("s", { row: "one", offset: 12 });
    hear(2, delta("two"));
    chats.openChat("s");
    expect(texts()).toEqual(["one", "two"]);
    expect(chats.placeOf("s")).toEqual({ row: "one", offset: 12 });
    expect(asked()).toHaveLength(0);
  });

  describe("in the middle of its history", () => {
    const all = Array.from({ length: 1000 }, (_, at) => said(`${at + 1}`, at % 10 ? {} : { role: "user" }));
    const reply = async (blocks = all) => {
      const { params, answer } = asked().shift()!;
      const end = Math.min(blocks.length, (params.beforePos ?? blocks.length + 1) - 1);
      const from = Math.max(0, end - params.limit);
      answer(page(blocks.slice(from, end), 5, { fromPos: from + 1 }));
      await settle();
    };
    /** Reads it at 305, goes, and opens so many others that nothing of it is held. */
    const leave = async () => {
      chats.showMessage("s", 305);
      const close = chats.openChat("s");
      await reply();
      await reply();
      chats.keepPlace("s", { row: "307", offset: 12 });
      close();
      for (let at = 0; at < 9; at += 1) (await open(page([said(`${at}`)], 1), `s${at}`))();
      await settle();
    };

    it("is read there again after it was let go of, with what came since at its end", async () => {
      await leave();
      chats.openChat("s");
      const now = [...all, said("new")];
      await reply(now);
      expect(chat().status).toBe("loading");
      await reply(now);
      expect(chat()).toMatchObject({ status: "ready", later: true, found: null });
      expect(chats.placeOf("s")).toEqual({ row: "307", offset: 12 });
      expect(texts()).toContain("307");
      chats.showEnd("s");
      expect(texts().at(-1)).toBe("new");
    });

    it("is read there also when it was only read ahead in between", async () => {
      await leave();
      chats.readAhead("s")();
      await settle();
      fake.asked = [];
      chats.openChat("s");
      await reply();
      await reply();
      expect(chats.placeOf("s")).toEqual({ row: "307", offset: 12 });
    });

    it("opens at its end once its tab was closed", async () => {
      await leave();
      fake.closed("w", "session:s");
      await settle();
      chats.openChat("s");
      await reply();
      expect(chat()).toMatchObject({ status: "ready", later: false });
      expect(chats.placeOf("s")).toBeNull();
    });
  });

  it("is let go of when many others were opened since", async () => {
    for (let at = 0; at < 10; at += 1) {
      (await open(page([said(`${at}`)], 1), `s${at}`))();
      await settle();
    }
    chats.openChat("s9");
    expect(asked()).toHaveLength(0);
    chats.openChat("s0");
    expect(asked()).toHaveLength(1);
  });
});
