import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../lib/protocol";

type Params = { sessionId: string; cwd: string; text: string; nonce: string; files?: unknown[] };
const fake = vi.hoisted(() => ({ answer: [] as (() => Promise<unknown>)[], started: [] as Params[], kept: null as string | null, on: {} as Record<string, (payload: unknown) => void>, letters: 0, pending: [] as object[] }));
vi.mock("../lib/client", () => ({
  client: {
    on: (event: string, listener: (payload: unknown) => void) => (fake.on[event] = listener),
    request: (method: string, params: Params) => {
      if (method === "state_get") return Promise.resolve(fake.kept);
      if (method === "mailbox_pending") return Promise.resolve((fake.letters++, fake.pending));
      if (method !== "turn_start") return Promise.resolve(null);
      fake.started.push(params);
      return (fake.answer.shift() ?? (() => Promise.resolve({ working: true, delivery: "started" })))();
    },
  },
}));
vi.mock("../lib/client/registry", async (original) => ({ ...(await original<object>()), workspaceOn: () => ({ path: "/work" }) }));
vi.mock("./sessions", async () => ({
  onSessionsGone: () => {},
  useSessions: (await import("zustand")).create(() => ({ rows: { s: { id: "s", name: "Me", workspaceId: "w" }, b: { id: "b", name: "Lead", workspaceId: "w" }, x: { id: "x", name: "Far", workspaceId: "other" } } })),
}));
const wroteTo = vi.hoisted(() => vi.fn());
vi.mock("./browserNos", () => ({ wroteTo }));
vi.mock("./transcripts", () => ({ showEnd: () => {}, chatOf: () => ({ rows: [], row: new Map(), blocks: new Map() }) }));

const { hasLanded, lastSent, openChatDraft, say, send, sendAgain, useComposing, watchLetters, writeAgain } = await import("./composer");
const { changeDraft, draftOf, useDrafts } = await import("./drafts");

const draft = () => draftOf(useDrafts.getState(), "s");
const write = (text: string) => {
  changeDraft("s", () => ({ text }));
  send("s");
};
const down = Object.assign(new Error("That machine is off"), { name: "EnvDown" });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(fake, { answer: [], started: [] });
  wroteTo.mockClear();
  useDrafts.setState({}, true);
});

describe("sending", () => {
  it("empties the field at once, and forgets the message once the chat has it", async () => {
    write("  ask @Lead and @Far ");
    expect(draft()).toMatchObject({ text: "", out: [{ text: "ask @Lead and @Far", taken: false }] });
    expect(lastSent("s")?.text).toBe("ask @Lead and @Far");
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.started[0]!.text).toBe("ask [@Lead](crew:b) and @Far");
    expect(draft().out[0]!.taken).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(draft().out).toEqual([]);
  });

  it("says the folder it works in, which an older crewd does not find by itself", async () => {
    write("one");
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.started[0]!.cwd).toBe("/work");
  });

  it("sends the next one as soon as crewd has the one before", async () => {
    write("one");
    write("two");
    expect(fake.started).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.started.map(({ text }) => text)).toEqual(["one", "two"]);
  });

  it("says what was chosen, and leaves what was being written", async () => {
    changeDraft("s", () => ({ text: "not yet" }));
    say("s", "Plan my week");
    expect(draft()).toMatchObject({ text: "not yet", out: [{ text: "Plan my week" }] });
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.started.map(({ text }) => text)).toEqual(["Plan my week"]);
  });

  it("sends nothing while there is nothing", () => {
    write("  ");
    expect(draft().out).toEqual([]);
  });

  it("asks again with the same nonce when the link drops, and says it when it drops twice", async () => {
    fake.answer = [() => Promise.reject(down)];
    write("one");
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.started.map(({ nonce }) => nonce)).toEqual([draft().out[0]!.nonce, draft().out[0]!.nonce]);
    expect(draft().out[0]!.problem).toBeNull();
  });

  it("keeps one that did not go, to be sent again or written again", async () => {
    fake.answer = [() => Promise.reject(new Error("No room"))];
    write("one");
    await vi.advanceTimersByTimeAsync(10);
    expect(draft().out[0]!.problem).toBe("No room");
    fake.answer = [() => Promise.reject(new Error("Still none"))];
    expect(wroteTo.mock.calls).toEqual([["s"]]);
    sendAgain("s", draft().out[0]!);
    expect(wroteTo.mock.calls).toEqual([["s"], ["s"]]);
    expect(draft().out[0]!.problem).toBeNull();
    await vi.advanceTimersByTimeAsync(10);
    expect(draft().out[0]!.problem).toBe("Still none");
    changeDraft("s", () => ({ text: "two" }));
    writeAgain("s", draft().out[0]!.nonce);
    expect(draft()).toMatchObject({ text: "one\n\ntwo", out: [] });
  });
});

describe("a window that comes back", () => {
  const here = new Map<string, string>();
  const message = { text: "look", files: [], named: [], after: null };
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", { getItem: (key: string) => here.get(key) ?? null, setItem: (key: string, value: string) => here.set(key, value), removeItem: (key: string) => here.delete(key) });

  it("sends what was on its way with the nonce it had, and leaves the field alone", async () => {
    fake.kept = JSON.stringify({ text: "half", files: [], at: 1, out: [{ ...message, nonce: "n1", at: Date.now() - 5000 }, { ...message, nonce: "n2", text: "old", at: Date.now() - 3_600_000 }] });
    void openChatDraft("s");
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.started.map(({ nonce, text }) => [nonce, text])).toEqual([["n1", "look"]]);
    // Nobody wrote it now: what they said no to since stands.
    expect(wroteTo).not.toHaveBeenCalled();
    // One from long ago waits to be told.
    expect(draft()).toMatchObject({ text: "half", out: [{ nonce: "n1", taken: true }, { nonce: "n2", problem: expect.any(String) }] });
  });
});

describe("a message in the chat", () => {
  const said = (id: string, text: string, letterId?: string): Block => ({ id, role: "user", text, ...(letterId && { letterId }) });
  const chat = (...blocks: Block[]) =>
    ({ rows: blocks.map(({ id }) => id), row: new Map(blocks.map(({ id }) => [id, { by: "me" }])), blocks: new Map(blocks.map((block) => [block.id, block])) }) as unknown as Parameters<typeof hasLanded>[0];

  it("is known by its words, after what was said before it, or by its letter", () => {
    expect(hasLanded(chat(said("1", "yes")), { text: "yes", after: "1" })).toBe(false);
    expect(hasLanded(chat(said("1", "yes"), said("2", "yes")), { text: "yes", after: "1" })).toBe(true);
    expect(hasLanded(chat(said("1", "ask [@Lead](crew:b)")), { text: "ask @Lead", after: null })).toBe(true);
    expect(hasLanded(chat(said("1", "other", "l")), { text: null, letterId: "l", after: null })).toBe(true);
  });
});

it("asks what waits in a chat once, and again after crewd says it changed", async () => {
  const look = async (id: string) => {
    fake.letters = 0;
    const leave = watchLetters(id);
    await vi.advanceTimersByTimeAsync(1);
    return leave;
  };
  const leave = await look("b");
  expect(fake.letters).toBe(1);
  fake.on["mailbox-changed"]!({ sessionId: "b" });
  await vi.advanceTimersByTimeAsync(1);
  expect(fake.letters).toBe(2);
  leave();
  (await look("b"))();
  expect(fake.letters).toBe(0);
  fake.on["mailbox-changed"]!({ sessionId: "b" });
  expect(fake.letters).toBe(0);
  await look("b");
  expect(fake.letters).toBe(1);
});

it("keeps what was read where it is until the chat has had the time to show it", async () => {
  const held = () => (useComposing.getState().letters["x"] ?? []).map(({ id }) => id);
  const change = async (...ids: string[]) => {
    fake.pending = ids.map((id) => ({ id, text: id, from: { kind: "user" }, queue: "waiting" }));
    fake.on["mailbox-changed"]!({ sessionId: "x" });
    await vi.advanceTimersByTimeAsync(1);
  };
  const leave = watchLetters("x");
  await change("1", "2", "3");
  await change("2", "3");
  expect(held()).toEqual(["1", "2", "3"]);
  await vi.advanceTimersByTimeAsync(3000);
  expect(held()).toEqual(["2", "3"]);
  await change();
  leave();
  fake.pending = [];
});
