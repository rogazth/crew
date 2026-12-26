import { beforeEach, expect, it, vi } from "vitest";
import type { Session } from "../lib/types";

type Asked = { env: string; answer: (list: Session[]) => void; fail: () => void };
const fake = vi.hoisted(() => ({ asked: [] as unknown[], every: true }));
vi.mock("../lib/client", () => ({
  client: {
    on: () => {},
    request: (method: string, _params: object, env: string) =>
      method === "session_list" ? new Promise((answer, refuse) => fake.asked.push({ env, answer, fail: () => refuse(new Error("no")) })) : Promise.resolve(null),
  },
}));
vi.mock("../lib/client/registry", () => ({
  LOCAL: "local",
  envsOf: () => ["local", "studio"],
  everyoneListed: () => fake.every,
  keptSessions: () => [],
  linkOf: () => ({ status: "online", mismatch: false }),
  newIdOf: () => null,
  onConnected: () => {},
  subscribeLinks: () => {},
}));

let sessions: typeof import("./sessions");
const whole = () => sessions.useSessions.getState().whole.w ?? false;
const next = async (env: string, does: (one: Asked) => void) => {
  const asked = fake.asked as Asked[];
  does(asked.splice(asked.findIndex((one) => one.env === env), 1)[0]!);
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(fake, { asked: [], every: true });
  sessions = await import("./sessions");
});

it("knows all there are only once every machine of the workspace has said its own", async () => {
  const heard = vi.fn();
  sessions.onSessionsWhole(heard);
  sessions.watchSessions("w");
  await next("local", (one) => one.answer([]));
  expect(whole()).toBe(false);
  // One that could not say it is not one that has none.
  await next("studio", (one) => one.fail());
  sessions.watchSessions("w");
  await vi.advanceTimersByTimeAsync(0);
  expect([whole(), heard.mock.calls.length]).toEqual([false, 0]);
  await vi.advanceTimersByTimeAsync(1000);
  await next("studio", (one) => one.answer([]));
  expect([whole(), heard.mock.calls.length]).toEqual([true, 1]);
});

it("is not taken for whole when the one that fails is the last to", async () => {
  const heard = vi.fn();
  sessions.onSessionsWhole(heard);
  sessions.watchSessions("w");
  await next("studio", (one) => one.fail());
  await next("local", (one) => one.answer([]));
  expect([whole(), heard.mock.calls.length]).toEqual([false, 0]);
});
