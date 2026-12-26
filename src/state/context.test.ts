import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ContextReading } from "../lib/protocol";

const fake = vi.hoisted(() => ({
  asked: [] as { sessionId: string; answer: (reading: unknown) => void; fail: () => void }[],
  hear: (_payload: unknown) => {},
  connected: (_env: string) => {},
  gone: (_ids: ReadonlySet<string>) => {},
}));
vi.mock("../lib/client", () => ({
  client: {
    on: (_event: string, listener: typeof fake.hear) => (fake.hear = listener),
    request: (_method: string, { sessionId }: { sessionId: string }) => new Promise((answer, reject) => fake.asked.push({ sessionId, answer, fail: () => reject(new Error("Unknown method")) })),
  },
}));
vi.mock("../lib/client/registry", () => ({ envOfSession: (id: string) => (id.startsWith("far") ? "far" : "local"), onConnected: (hook: typeof fake.connected) => (fake.connected = hook) }));
vi.mock("./sessions", () => ({ onSessionsGone: (hook: typeof fake.gone) => (fake.gone = hook) }));

const { useContexts, watchContext } = await import("./context");
const of = (id: string) => useContexts.getState()[id];
const says = (sessionId: string, reading: ContextReading) => fake.hear({ sessionId, seq: 1, event: { type: "context.updated", ...reading } });
const settle = () => new Promise((done) => setTimeout(done));
const stops: (() => void)[] = [];
const watch = (id: string) => {
  const stop = watchContext(id);
  stops.push(stop);
  return stop;
};

beforeEach(() => (fake.asked = []));
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  fake.gone(new Set(["a", "far"]));
});

it("asks once for a chat, and not again on coming back to it", async () => {
  const stop = watch("a");
  fake.asked[0]!.answer({ used: 12, window: 200 });
  await settle();
  stop();
  stops.length = 0;
  says("a", { used: 30 });
  watch("a");
  expect(fake.asked).toHaveLength(1);
  expect(of("a")).toEqual({ used: 30, window: 200 });
});

it("does not let an answer write over what was said after it was asked", async () => {
  watch("a");
  says("a", { used: 40, window: 200 });
  fake.asked[0]!.answer({ used: 5, window: 200 });
  await settle();
  expect(of("a")!.used).toBe(40);
});

it("asks again when its machine is back, and only that machine's", async () => {
  watch("a");
  watch("far");
  fake.asked[1]!.answer({ used: 5, window: 200 });
  await settle();
  fake.connected("far");
  expect(fake.asked.map(({ sessionId }) => sessionId)).toEqual(["a", "far", "far"]);
  // Its conversation started anew meanwhile, and nothing was counted yet.
  fake.asked[2]!.answer(null);
  await settle();
  expect(of("far")).toBeUndefined();
});

it("leaves it unsaid when crewd is older or has no reading", async () => {
  watch("a");
  fake.asked[0]!.fail();
  await settle();
  expect(of("a")).toBeUndefined();
  fake.hear({ sessionId: "a", seq: 1, event: { type: "message.delta", text: "hi" } });
  expect(of("a")).toBeUndefined();
});

it("lets go of a reading of the conversation before", async () => {
  watch("a");
  says("a", { used: 40, window: 200 });
  says("a", { used: 40, reset: true } as ContextReading);
  expect(of("a")).toEqual({ used: 40 });
  says("a", { used: 0, reset: true } as ContextReading);
  expect(of("a")).toBeUndefined();
});
