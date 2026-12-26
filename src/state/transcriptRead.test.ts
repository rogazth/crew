import { beforeEach, expect, it, vi } from "vitest";
import type { Session } from "../lib/types";

const fake = vi.hoisted(() => ({ asked: [] as [string, object][], fails: false }));
vi.mock("../lib/client", () => ({
  client: { request: (method: string, params: object) => (fake.asked.push([method, params]), fake.fails ? Promise.reject(new Error("off")) : Promise.resolve(null)) },
}));
vi.mock("./sessions", async () => ({ useSessions: (await import("zustand")).create(() => ({ rows: {} })) }));

const { readWhileShown } = await import("./transcriptRead");
const { useSessions } = await import("./sessions");
const put = (row: Partial<Session>) => useSessions.setState({ rows: { s: { id: "s", cursor: 0, userSeen: 0, status: "idle", ...row } as Session } });
const asked = () => fake.asked.splice(0).map(([method, params]) => [method, params]);
let focused = true;

beforeEach(() => {
  Object.assign(fake, { asked: [], fails: false });
  focused = true;
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => focused }));
  put({});
});

it("marks what there is, and each thing that comes, once", () => {
  put({ cursor: 4, userSeen: 2 });
  const stop = readWhileShown("s");
  expect(asked()).toEqual([["session_mark_seen", { id: "s", cursor: 4 }]]);
  put({ cursor: 4, userSeen: 2, name: "Renamed" });
  expect(asked()).toEqual([]);
  put({ cursor: 4, userSeen: 4, status: "done" });
  expect(asked()).toEqual([["session_mark_read", { id: "s" }]]);
  put({ cursor: 4, userSeen: 4 });
  put({ cursor: 4, userSeen: 4, status: "done" });
  expect(asked()).toHaveLength(1);
  stop();
  put({ cursor: 9 });
  expect(asked()).toEqual([]);
});

it("waits for the person to look at the window", () => {
  focused = false;
  put({ status: "error" });
  readWhileShown("s");
  expect(asked()).toEqual([]);
  focused = true;
  window.dispatchEvent(new Event("focus"));
  expect(asked()).toEqual([["session_mark_read", { id: "s" }]]);
});

it("tries again when it did not get there", async () => {
  fake.fails = true;
  put({ status: "done" });
  readWhileShown("s");
  await Promise.resolve();
  await Promise.resolve();
  asked();
  window.dispatchEvent(new Event("focus"));
  expect(asked()).toHaveLength(1);
});
