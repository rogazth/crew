import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
const openStream = vi.fn();
const writeStream = vi.fn();
const reconnects: Array<(here?: (id: string) => boolean) => void> = [];

vi.mock("./client", () => ({
  client: {
    request,
    on: () => () => {},
    onReconnect: (hook: (here?: (id: string) => boolean) => void) => {
      reconnects.push(hook);
      return () => {};
    },
    openStream,
    writeStream,
  },
}));

const pty = await import("./pty");

describe("pty", () => {
  beforeEach(() => {
    request.mockReset();
    openStream.mockReset();
    openStream.mockReturnValue(() => {});
    request.mockImplementation((method: string, params: { from: number }) =>
      Promise.resolve(method === "pty_attach" ? { start: params.from, emitted: params.from } : null),
    );
  });

  it("does not count writes queued before a resync toward the replay", () => {
    const parsed = pty.parsedCount();
    parsed.attached(100);
    const before = parsed.write(40);
    parsed.resync();
    parsed.attached(0);
    // xterm parses what it had queued after the reset, and calls back.
    expect(before()).toBe(false);
    expect(parsed.processed).toBe(0);
    const after = parsed.write(25);
    expect(after()).toBe(true);
    expect(parsed.processed).toBe(25);
  });

  it("attaches a new stream from its first byte and drops what was buffered for it", async () => {
    const off = pty.subscribePty("t", () => {}, () => {});
    await pty.attachPty("t", 1);
    // The first stream delivered some bytes to this view.
    const deliver = openStream.mock.calls[0]?.[1] as (bytes: Uint8Array) => void;
    deliver(new Uint8Array(500));

    // A respawn: a new stream for the same terminal.
    await pty.attachPty("t", 2);
    const [streamId, , , replay] = openStream.mock.calls[1] ?? [];
    expect([streamId, replay]).toEqual([2, false]);
    const attaches = request.mock.calls.filter(([method]) => method === "pty_attach").map(([, params]) => params);
    expect(attaches).toEqual([
      { id: "t", from: 0 },
      { id: "t", from: 0 },
    ]);
    off();
  });
});

describe("pty after its machine's Crew restarted", () => {
  const gone = new Error("Terminal is not running");
  const answer = (attach: (params: { from: number }) => Promise<unknown>) =>
    request.mockImplementation((method: string, params: { from: number }) =>
      method === "pty_attach" ? attach(params) : Promise.resolve(null),
    );
  const reconnect = async () => {
    reconnects[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const writes = () => request.mock.calls.filter(([method]) => method === "pty_write").length;

  beforeEach(() => {
    request.mockReset();
    openStream.mockReset();
    openStream.mockReturnValue(() => {});
    writeStream.mockReset();
    answer(({ from }) => Promise.resolve({ start: from, emitted: from }));
  });

  it("forgets the stream of a terminal it lost and says so", async () => {
    const onGone = vi.fn();
    const off = pty.subscribePty("lost", () => {}, () => {}, undefined, onGone);
    await pty.attachPty("lost", 7);
    answer(() => Promise.reject(gone));
    await reconnect();
    expect(onGone).toHaveBeenCalledOnce();
    void pty.writePty("lost", "a");
    expect([writeStream.mock.calls.length, writes()]).toEqual([0, 1]);
    off();
  });

  it("says how a terminal ended while it was away, instead of losing it", async () => {
    const onExit = vi.fn();
    const onGone = vi.fn();
    const off = pty.subscribePty("over", () => {}, onExit, undefined, onGone);
    await pty.attachPty("over", 7);
    answer(({ from }) => Promise.resolve({ start: from, emitted: from, stream: null, ended: { code: 0 } }));
    await reconnect();
    expect(onExit.mock.calls).toEqual([[0]]);
    expect(onGone).not.toHaveBeenCalled();
    await reconnect();
    expect(onExit).toHaveBeenCalledOnce();
    off();
  });

  it("writes by name until the daemon has answered for the terminal", async () => {
    const off = pty.subscribePty("slow", () => {}, () => {});
    await pty.attachPty("slow", 7);
    answer(() => new Promise(() => {}));
    await reconnect();
    void pty.writePty("slow", "a");
    expect([writeStream.mock.calls.length, writes()]).toEqual([0, 1]);
    off();
  });

  it("keeps a terminal whose machine is down again", async () => {
    const onGone = vi.fn();
    const off = pty.subscribePty("down", () => {}, () => {}, undefined, onGone);
    await pty.attachPty("down", 7);
    answer(() => Promise.reject(new Error("devbox is not reachable")));
    await reconnect();
    expect(onGone).not.toHaveBeenCalled();
    off();
  });

  it("moves to the stream another window started it on", async () => {
    const off = pty.subscribePty("theirs", () => {}, () => {});
    await pty.attachPty("theirs", 7);
    answer(({ from }) => Promise.resolve({ start: from, emitted: from, stream: 9 }));
    await reconnect();
    void pty.writePty("theirs", "a");
    expect(openStream.mock.calls.at(-1)?.[0]).toBe(9);
    expect(writeStream.mock.calls.at(-1)?.[0]).toBe(9);
    off();
  });
});
