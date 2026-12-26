import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const crewd = vi.hoisted(() => ({
  killed: [] as string[],
  started: [] as string[],
  heard: null as null | { bytes: (bytes: Uint8Array) => void },
  exit: null as null | ((payload: unknown, envId: string) => void),
  spawn: () => Promise.resolve({ is: "up" }) as Promise<unknown>,
  kill: () => Promise.resolve(),
}));
vi.hoisted(() => vi.stubGlobal("addEventListener", () => {}));
vi.mock("../lib/client", () => ({
  client: {
    request: (_: string, { id }: { id: string }) => (crewd.killed.push(id), crewd.kill()),
    on: (_: string, hear: typeof crewd.exit) => ((crewd.exit = hear), () => {}),
  },
}));
vi.mock("../lib/client/registry", () => ({ LOCAL: "local", onConnected: () => () => {}, placeSession: () => {}, subscribeLinks: () => () => {}, getLinks: () => [], linkOf: () => null }));
vi.mock("../lib/terminalWire", () => ({
  wire: ({ id }: { id: string }, heard: NonNullable<typeof crewd.heard>) => ({
    spawn: () => {
      crewd.started.push(id);
      crewd.heard = heard;
      return crewd.spawn();
    },
    close: () => {},
  }),
}));

const { connectGit, leaveGit, useGitConnects } = await import("./gitConnect");
const now = () => useGitConnects.getState().local;
const prints = (text: string) => crewd.heard!.bytes(new TextEncoder().encode(text));
const ends = (code: number) => (crewd.exit!({ id: crewd.started.at(-1), code }, "local"), vi.advanceTimersByTimeAsync(200));
const land = vi.fn(async () => true);
const begin = async () => {
  void connectGit("local", { land });
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(crewd, { killed: [], started: [], spawn: () => Promise.resolve({ is: "up" }) });
  land.mockClear();
});
afterEach(() => {
  leaveGit("local");
  useGitConnects.setState({}, true);
  vi.useRealTimers();
});

describe("connecting", () => {
  it("goes from the code to what they came for, and leaves nothing said", async () => {
    await begin();
    prints("one-time code: AB12-");
    expect(now()).toEqual({ stage: "asking" });
    prints("CD34\r\n");
    expect(now()).toEqual({ stage: "waiting", code: "AB12-CD34" });
    await ends(0);
    expect(land).toHaveBeenCalledOnce();
    expect(now()).toBeUndefined();
    expect(crewd.killed).toEqual([]);
  });

  it("ends one that never gives a code, and one that is never answered", async () => {
    await begin();
    await vi.advanceTimersByTimeAsync(46_000);
    expect(now()).toEqual({ stage: "failed", why: "slow", tool: false });
    await begin();
    prints("one-time code: AB12-CD34\r\n");
    await vi.advanceTimersByTimeAsync(17 * 60_000);
    expect(now()).toEqual({ stage: "failed", why: "expired", tool: false });
    expect(crewd.killed).toEqual(crewd.started);
  });

  it("ends the one that was left while it was being started once it has", async () => {
    let up = () => {};
    crewd.spawn = () => new Promise((resolve) => (up = () => resolve(null)));
    await begin();
    leaveGit("local");
    await vi.advanceTimersByTimeAsync(0);
    expect(now()).toBeUndefined();
    crewd.killed = [];
    up();
    await vi.advanceTimersByTimeAsync(0);
    expect(crewd.killed).toEqual(crewd.started);
  });

  it("is not ended by the wait of a try that failed before it", async () => {
    crewd.spawn = () => Promise.reject(new Error("The connection was lost"));
    await begin();
    expect(now()).toEqual({ stage: "failed", why: "stopped", tool: false });
    crewd.spawn = () => Promise.resolve({ is: "up" });
    await vi.advanceTimersByTimeAsync(3_000);
    await begin();
    prints("one-time code: AB12-CD34\r\n");
    crewd.killed = [];
    await vi.advanceTimersByTimeAsync(46_000);
    expect(now()).toEqual({ stage: "waiting", code: "AB12-CD34" });
    expect(crewd.killed).toEqual([]);
  });

  it("says so when it is connected and there is still nothing to read", async () => {
    land.mockResolvedValueOnce(false);
    await begin();
    await ends(0);
    expect(now()).toEqual({ stage: "failed", why: "other", tool: false });
  });
});
