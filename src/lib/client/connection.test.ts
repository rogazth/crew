import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Connection, EnvDown, uploadFrame } from "./connection";
import { CallTimeout } from "./deadlines";
import { trace } from "../trace";

vi.mock("../trace", async (original) => ({
  ...(await original<typeof import("../trace")>()),
  trace: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), flush: vi.fn() },
}));

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 0;
  binaryType = "";
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
  onclose: ((event?: { code: number; wasClean: boolean }) => void) | null = null;
  sent: string[] = [];
  frames: Uint8Array[] = [];
  /** A socket lost to a sleep or a change of network: `close` never brings its `onclose`. */
  dead = false;

  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }

  send(data: string | Uint8Array) {
    if (typeof data === "string") this.sent.push(data);
    else this.frames.push(data);
  }

  close(code?: number) {
    this.readyState = 3;
    if (this.dead) return;
    this.onclose?.(code === undefined ? undefined : { code, wasClean: false });
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  hello(boot?: string, methods?: string[]) {
    this.onmessage?.({ data: JSON.stringify({ event: "hello", payload: { protocol: 1, version: "0.1.0", boot, methods } }) });
  }
}

const endpoint = () => Promise.resolve({ url: "ws://100.64.0.2:17877", token: "tok" });

function latest(): FakeSocket {
  const socket = FakeSocket.instances.at(-1);
  if (!socket) throw new Error("no socket yet");
  return socket;
}

describe("Connection", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is online only once the daemon says hello", async () => {
    const conn = new Connection("vps", endpoint, true);
    const opened = conn.connect();
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    latest().open();
    expect(conn.status).toBe("connecting");
    expect(latest().sent[0]).toBe(JSON.stringify({ auth: "tok" }));
    latest().hello();
    await opened;
    expect(conn.status).toBe("online");
    expect(conn.version).toBe("0.1.0");
    conn.stop();
  });

  it("says the token was refused when the socket closes before hello", async () => {
    const conn = new Connection("vps", endpoint, true);
    const opened = conn.connect();
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    latest().open();
    latest().close();
    await expect(opened).rejects.toThrow("refused the token");
    expect(conn.status).toBe("offline");
    expect(conn.error).toContain("refused the token");
    conn.stop();
  });

  it("gives up on a host that never answers, and keeps trying behind it", async () => {
    const conn = new Connection("vps", endpoint, true);
    const opened = conn.connect();
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    vi.advanceTimersByTime(8_000);
    await expect(opened).rejects.toThrow("No answer from 100.64.0.2:17877");
    expect(conn.status).toBe("offline");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.instances.length).toBeGreaterThan(1);
    latest().open();
    latest().hello();
    await vi.waitFor(() => expect(conn.status).toBe("online"));
    expect(conn.error).toBeNull();
    conn.stop();
  });

  it("fails a request at once while the machine is offline", async () => {
    const conn = new Connection("vps", endpoint, true);
    const opened = conn.connect();
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    latest().onerror?.();
    await expect(opened).rejects.toThrow("Could not reach");
    await expect(conn.request("session_list", {})).rejects.toBeInstanceOf(EnvDown);
    conn.stop();
  });

  it("says the machine is down, and why, to a request whose own attempt to connect fails", async () => {
    const conn = new Connection("vps", endpoint, true);
    const calls = [conn.request("write_temp_file", {}), conn.uploadPiece("up", 0, new Uint8Array([1]))];
    const failed = Promise.all(
      calls.map(async (call) => {
        const error = await call.catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(EnvDown);
        expect((error as Error).message).toContain("Could not reach");
      }),
    );
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    latest().onerror?.();
    await failed;
    conn.stop();
  });

  it("drops to connecting when a live socket closes, and reconnects", async () => {
    const conn = new Connection("vps", endpoint, true);
    const back = vi.fn();
    conn.onReconnect = back;
    const opened = conn.connect();
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    latest().open();
    latest().hello();
    await opened;

    const pending = conn.request("session_list", {});
    latest().close();
    await expect(pending).rejects.toBeInstanceOf(EnvDown);
    expect(conn.status).toBe("connecting");

    await vi.advanceTimersByTimeAsync(300);
    latest().open();
    latest().hello();
    await vi.waitFor(() => expect(conn.status).toBe("online"));
    expect(back).toHaveBeenCalledTimes(1);
    conn.stop();
  });
  describe("deadlines", () => {
    async function online(conn: Connection): Promise<FakeSocket> {
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
      latest().open();
      latest().hello();
      await opened;
      return latest();
    }
    /** The id of the call just made, once it is on the wire. */
    const lastId = async (socket: FakeSocket) => {
      await vi.advanceTimersByTimeAsync(0);
      return (JSON.parse(socket.sent.at(-1) as string) as { id: number }).id;
    };
    const answer = (socket: FakeSocket, id: number) =>
      socket.onmessage?.({ data: JSON.stringify({ id, ok: true, result: "late" }) });

    it("gives up on a call the machine never answers, and drops the late answer", async () => {
      const conn = new Connection("vps", endpoint, true);
      const socket = await online(conn);
      const call = conn.request("session_list", {});
      const id = await lastId(socket);
      const failed = expect(call).rejects.toBeInstanceOf(CallTimeout);
      vi.advanceTimersByTime(59_000);
      let settled = false;
      void call.catch(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      vi.advanceTimersByTime(1_000);
      await failed;
      answer(socket, id);
      // The link is still up: the next call goes out and settles.
      const next = conn.request("session_list", {});
      answer(socket, await lastId(socket));
      await expect(next).resolves.toBe("late");
      conn.stop();
    });

    it("waits as long as it takes for a call that waits on the person", async () => {
      const conn = new Connection("vps", endpoint, true);
      const socket = await online(conn);
      const call = conn.request("browser_cookies_read", {});
      const id = await lastId(socket);
      vi.advanceTimersByTime(60 * 60_000);
      answer(socket, id);
      await expect(call).resolves.toBe("late");
      conn.stop();
    });

    it("gives a long call its own, longer deadline", async () => {
      const conn = new Connection("vps", endpoint, true);
      const socket = await online(conn);
      const call = conn.request("worktree_add", { path: "/r", branch: "b" });
      const id = await lastId(socket);
      vi.advanceTimersByTime(5 * 60_000);
      answer(socket, id);
      await expect(call).resolves.toBe("late");
      conn.stop();
    });

    it("counts an upload piece's deadline from the last piece that landed", async () => {
      const conn = new Connection("vps", endpoint, true);
      const socket = await online(conn);
      const pieceId = (index: number) => new DataView(socket.frames[index]?.buffer ?? new ArrayBuffer(8)).getUint32(4, true);
      const pieces = [0, 1, 2].map((n) => conn.uploadPiece("up", n * 10, new Uint8Array([n])));
      await vi.waitFor(() => expect(socket.frames).toHaveLength(3));
      // Each piece lands 40 s after the one before: slow, but moving.
      vi.advanceTimersByTime(40_000);
      answer(socket, pieceId(0));
      vi.advanceTimersByTime(40_000);
      answer(socket, pieceId(1));
      vi.advanceTimersByTime(40_000);
      answer(socket, pieceId(2));
      await expect(Promise.all(pieces)).resolves.toEqual(["late", "late", "late"]);

      const stuck = conn.uploadPiece("up", 30, new Uint8Array([3]));
      const failed = expect(stuck).rejects.toBeInstanceOf(CallTimeout);
      await vi.advanceTimersByTimeAsync(0);
      vi.advanceTimersByTime(61_000);
      await failed;
      conn.stop();
    });
  });

  describe("upload pieces", () => {
    async function online(conn: Connection): Promise<FakeSocket> {
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
      latest().open();
      latest().hello();
      await opened;
      return latest();
    }

    const answer = (socket: FakeSocket, id: number, reply: object) =>
      socket.onmessage?.({ data: JSON.stringify({ id, ...reply }) });

    it("lays a piece out as stream 0, request id, offset, id length, id, bytes, little endian", () => {
      const frame = uploadFrame(0x01020304, "ab", 2 ** 33 + 5, new Uint8Array([9, 8, 7]));
      expect([...frame]).toEqual([
        0, 0, 0, 0, // stream 0
        4, 3, 2, 1, // request id
        5, 0, 0, 0, 2, 0, 0, 0, // offset, u64
        2, // id length
        97, 98, // "ab"
        9, 8, 7, // the piece
      ]);
      expect([...uploadFrame(1, "x", 0, new Uint8Array())]).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 120]);
      expect(() => uploadFrame(1, "x".repeat(256), 0, new Uint8Array())).toThrow("too long");
    });

    it("sends a piece as one binary frame on the request ids JSON calls use, and settles with its answer", async () => {
      const conn = new Connection("vps", endpoint, true);
      const socket = await online(conn);
      const listing = conn.request("session_list", {});
      const piece = conn.uploadPiece("4f1c-up", 131072, new Uint8Array([1, 2, 3]));
      const failing = conn.uploadPiece("4f1c-up", 0, new Uint8Array([4]));
      await vi.waitFor(() => expect(socket.frames).toHaveLength(2));
      const listed = JSON.parse(socket.sent.at(-1) as string) as { id: number };
      const [first, second] = socket.frames.map((frame) => new DataView(frame.buffer).getUint32(4, true));
      expect([first, second]).toEqual([listed.id + 1, listed.id + 2]);
      expect([...(socket.frames[0] ?? [])]).toEqual([...uploadFrame(listed.id + 1, "4f1c-up", 131072, new Uint8Array([1, 2, 3]))]);

      answer(socket, second ?? 0, { ok: false, error: "Disk full" });
      answer(socket, first ?? 0, { ok: true, result: null });
      answer(socket, listed.id, { ok: true, result: [] });
      await expect(piece).resolves.toBeNull();
      await expect(failing).rejects.toThrow("Disk full");
      await expect(listing).resolves.toEqual([]);
      conn.stop();
    });

    it("waits for the link like a request, and is dropped with the rest when it closes", async () => {
      const conn = new Connection("vps", endpoint, true);
      const piece = conn.uploadPiece("up", 0, new Uint8Array([1]));
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().open();
      latest().hello();
      await vi.waitFor(() => expect(latest().frames).toHaveLength(1));
      latest().close();
      await expect(piece).rejects.toBeInstanceOf(EnvDown);
      conn.stop();
    });

    it("fails at once while the machine is offline, or when it needs an update", async () => {
      const conn = new Connection("vps", endpoint, true);
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().onerror?.();
      await expect(opened).rejects.toThrow("Could not reach");
      await expect(conn.uploadPiece("up", 0, new Uint8Array([1]))).rejects.toBeInstanceOf(EnvDown);
      expect(latest().frames).toHaveLength(0);
      conn.stop();

      const old = new Connection("vps", endpoint, true);
      old.mismatch = true;
      await expect(old.uploadPiece("up", 0, new Uint8Array([1]))).rejects.toThrow("can’t be reached");
      old.stop();
    });
  });

  describe("heartbeat", () => {
    async function beating(): Promise<{ conn: Connection; socket: FakeSocket }> {
      // The ping runs only where there is a window.
      vi.stubGlobal("window", {});
      const conn = new Connection("vps", endpoint, true);
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().open();
      latest().hello();
      await opened;
      const socket = latest();
      await vi.waitFor(() => expect(socket.sent.some((frame) => frame.includes('"method":"ping"'))).toBe(true));
      return { conn, socket };
    }

    /** A call the daemon answers right away, ping or not. */
    async function answered(conn: Connection, socket: FakeSocket) {
      const call = conn.request("session_list", {});
      await vi.waitFor(() => expect(socket.sent.at(-1)).toContain("session_list"));
      const { id } = JSON.parse(socket.sent.at(-1) as string) as { id: number };
      socket.onmessage?.({ data: JSON.stringify({ id, ok: true, result: [] }) });
      await call;
    }

    it("keeps a link whose ping waits behind calls it keeps answering, and closes it 15 s after the last answer", async () => {
      const { conn, socket } = await beating();
      for (let second = 0; second < 20; second += 2) {
        await vi.advanceTimersByTimeAsync(2_000);
        await answered(conn, socket);
      }
      // 20 s since the ping went out, unanswered, and the link is up.
      expect(socket.readyState).toBe(FakeSocket.OPEN);
      expect(socket.sent.filter((frame) => frame.includes('"method":"ping"'))).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(14_900);
      expect(socket.readyState).toBe(FakeSocket.OPEN);
      await vi.advanceTimersByTimeAsync(100);
      expect(socket.readyState).toBe(3);
      conn.stop();
    });

    it("closes a link that pushes events but answers nothing", async () => {
      const { conn, socket } = await beating();
      for (let second = 0; second < 14; second += 2) {
        await vi.advanceTimersByTimeAsync(2_000);
        socket.onmessage?.({ data: JSON.stringify({ event: "session.status", payload: {} }) });
      }
      await vi.advanceTimersByTimeAsync(1_000);
      expect(socket.readyState).toBe(3);
      conn.stop();
    });

    it("clears the wait when the ping itself is answered", async () => {
      const { conn, socket } = await beating();
      const ping = JSON.parse(socket.sent.find((frame) => frame.includes('"method":"ping"')) as string) as { id: number };
      await vi.advanceTimersByTimeAsync(9_000);
      socket.onmessage?.({ data: JSON.stringify({ id: ping.id, ok: true, result: null }) });
      await vi.advanceTimersByTimeAsync(0);
      expect(conn.latency).toBeGreaterThanOrEqual(9_000);
      // The next ping goes out on the next beat, with a fresh wait.
      await vi.advanceTimersByTimeAsync(1_000);
      expect(socket.sent.filter((frame) => frame.includes('"method":"ping"'))).toHaveLength(2);
      expect(socket.readyState).toBe(FakeSocket.OPEN);
      conn.stop();
    });
  });

  describe("trace", () => {
    const calls = (fn: unknown) => (fn as ReturnType<typeof vi.fn>).mock.calls as Array<[string, Record<string, unknown>]>;

    beforeEach(() => {
      for (const level of ["info", "warn", "error"] as const) vi.mocked(trace[level]).mockClear();
    });

    it("records the socket opening, closing with its code, and the retry that follows, per machine", async () => {
      const conn = new Connection("vps", endpoint, true);
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().open();
      latest().hello();
      await opened;
      expect(calls(trace.info).map(([message]) => message)).toEqual(["socket.connect", "socket.open"]);
      expect(calls(trace.info)[1]?.[1]).toMatchObject({ machine: "vps", attempt: 1 });
      latest().close(1006);
      expect(calls(trace.warn)[0]).toEqual([
        "socket.closed",
        expect.objectContaining({ machine: "vps", code: 1006, clean: false, retry: true }),
      ]);
      expect(calls(trace.info).map(([message]) => message)).toContain("socket.retry");
      conn.stop();
    });

    it("records a refused token, and a request the daemon refused by method and error, never its params", async () => {
      const conn = new Connection("vps", endpoint, true);
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().open();
      latest().close(1008);
      await expect(opened).rejects.toThrow();
      expect(calls(trace.warn).map(([message]) => message)).toContain("socket.refused");
      conn.stop();

      const live = new Connection("vps", endpoint, true);
      const up = live.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(2));
      latest().open();
      latest().hello();
      await up;
      const failing = live.request("pty_write", { id: "t1", data: "secret keystrokes" });
      await vi.waitFor(() => expect(latest().sent.length).toBeGreaterThan(1));
      const sent = JSON.parse(latest().sent.at(-1) as string) as { id: number };
      latest().onmessage?.({ data: JSON.stringify({ id: sent.id, ok: false, error: "Terminal is not running" }) });
      await expect(failing).rejects.toThrow("Terminal is not running");
      const failed = calls(trace.warn).find(([message]) => message === "request.failed");
      expect(failed?.[1]).toEqual({ machine: "vps", method: "pty_write", error: "Terminal is not running" });
      expect(JSON.stringify(calls(trace.warn))).not.toContain("secret keystrokes");
      live.stop();
    });

    it("records an endpoint that could not be had, a socket that errored and one that never answered, each with the attempt", async () => {
      const lost = new Connection("vps", () => Promise.reject(new Error("tailscale is not running")), true);
      await expect(lost.connect()).rejects.toThrow("tailscale is not running");
      expect(calls(trace.warn)).toContainEqual(["socket.no_endpoint", { machine: "vps", attempt: 1, error: "tailscale is not running" }]);
      lost.stop();

      const errored = new Connection("vps", endpoint, true);
      const failed = errored.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().onerror?.();
      await expect(failed).rejects.toThrow("Could not reach");
      // The host and port it tried, never the URL or the token.
      expect(calls(trace.warn)).toContainEqual(["socket.error", { machine: "vps", attempt: 1, host: "100.64.0.2:17877" }]);
      errored.stop();

      const silent = new Connection("vps", endpoint, true);
      const waiting = silent.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(2));
      vi.advanceTimersByTime(8_000);
      await expect(waiting).rejects.toThrow("No answer from");
      expect(calls(trace.warn)).toContainEqual(["socket.timeout", { machine: "vps", attempt: 1, waited_ms: 8_000 }]);
      silent.stop();
      expect(JSON.stringify(calls(trace.warn))).not.toContain("tok");
    });

    it("says once that a request met a machine that is down, however many follow", async () => {
      const conn = new Connection("vps", endpoint, true);
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().onerror?.();
      await expect(opened).rejects.toThrow("Could not reach");
      await expect(conn.request("pty_write", { id: "t1", data: "secret keystrokes" })).rejects.toBeInstanceOf(EnvDown);
      await expect(conn.request("session_list", {})).rejects.toBeInstanceOf(EnvDown);
      const down = calls(trace.warn).filter(([message]) => message === "request.machine_down");
      // The method and the machine, never the params.
      expect(down).toEqual([["request.machine_down", { machine: "vps", method: "pty_write" }]]);
      expect(JSON.stringify(calls(trace.warn))).not.toContain("secret keystrokes");
      conn.stop();
    });

    it("records a heartbeat nobody answered before it closes the socket", async () => {
      // The ping runs only where there is a window.
      vi.stubGlobal("window", {});
      const conn = new Connection("vps", endpoint, true);
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().open();
      latest().hello();
      await opened;
      const socket = latest();
      await vi.waitFor(() => expect(socket.sent.some((frame) => frame.includes('"method":"ping"'))).toBe(true));
      expect(calls(trace.warn).map(([message]) => message)).not.toContain("socket.ping_timeout");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(calls(trace.warn)).toContainEqual(["socket.ping_timeout", { machine: "vps", waited_ms: 15_000 }]);
      expect(socket.readyState).toBe(3);
      conn.stop();
    });
  });

  describe("links that go away", () => {
    async function online(conn: Connection, boot?: string): Promise<FakeSocket> {
      const before = FakeSocket.instances.length;
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(before));
      const socket = latest();
      socket.open();
      socket.hello(boot);
      await opened;
      return socket;
    }

    /** The link dropped: the retry right after it, up to its hello. */
    async function back(conn: Connection, boot?: string): Promise<FakeSocket> {
      const before = FakeSocket.instances.length;
      await vi.advanceTimersByTimeAsync(300);
      await vi.waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(before));
      const socket = latest();
      socket.open();
      socket.hello(boot);
      await vi.waitFor(() => expect(conn.status).toBe("online"));
      return socket;
    }

    it("resyncs a machine that was down when the window opened, once it first comes up", async () => {
      const conn = new Connection("vps", endpoint, true);
      const resync = vi.fn();
      conn.onReconnect = resync;
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      latest().onerror?.();
      await expect(opened).rejects.toThrow("Could not reach");

      await vi.advanceTimersByTimeAsync(1_000);
      latest().open();
      latest().hello();
      await vi.waitFor(() => expect(conn.status).toBe("online"));
      expect(resync).toHaveBeenCalledTimes(1);
      conn.stop();
    });

    it("does not resync a machine that came up at the first try", async () => {
      const conn = new Connection("vps", endpoint, true);
      const resync = vi.fn();
      conn.onReconnect = resync;
      await online(conn);
      expect(resync).not.toHaveBeenCalled();
      conn.stop();
    });

    it("gives up on a socket at once when woken, without waiting for a close that never comes", async () => {
      const conn = new Connection("vps", endpoint, true);
      const old = await online(conn);
      const call = conn.request("session_list", {});
      await vi.waitFor(() => expect(old.sent.at(-1)).toContain("session_list"));
      old.dead = true;

      conn.wake();
      await expect(call).rejects.toBeInstanceOf(EnvDown);
      expect(conn.status).toBe("connecting");
      expect(conn.ready).toBe(false);

      // A late answer on the old socket finds no one.
      const { id } = JSON.parse(old.sent.at(-1) as string) as { id: number };
      old.onmessage?.({ data: JSON.stringify({ id, ok: true, result: [] }) });
      await back(conn);
      expect(FakeSocket.instances).toHaveLength(2);
      conn.stop();
    });

    it("gives up on a socket whose ping went unanswered without waiting for its close", async () => {
      vi.stubGlobal("window", {});
      const conn = new Connection("vps", endpoint, true);
      const old = await online(conn);
      await vi.waitFor(() => expect(old.sent.some((frame) => frame.includes('"method":"ping"'))).toBe(true));
      old.dead = true;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(conn.status).toBe("connecting");
      await back(conn);
      expect(FakeSocket.instances).toHaveLength(2);
      conn.stop();
    });

    it("sends what was typed during a drop to the same run of the daemon", async () => {
      const conn = new Connection("vps", endpoint, true);
      const old = await online(conn, "run-a");
      old.close();
      const typed = conn.writeStream(3, new Uint8Array([108, 115]));
      const socket = await back(conn, "run-a");
      await expect(typed).resolves.toBeUndefined();
      expect(socket.frames).toHaveLength(1);
      conn.stop();
    });

    it("drops what was typed during a drop when the daemon came back as another run", async () => {
      const conn = new Connection("vps", endpoint, true);
      const old = await online(conn, "run-a");
      old.close();
      const typed = conn.writeStream(3, new Uint8Array([108, 115]));
      const socket = await back(conn, "run-b");
      await expect(typed).rejects.toBeInstanceOf(EnvDown);
      expect(socket.frames).toHaveLength(0);
      conn.stop();
    });

    it("drops what was typed during a drop when the daemon does not say its run", async () => {
      const conn = new Connection("vps", endpoint, true);
      const old = await online(conn);
      old.close();
      const typed = conn.writeStream(3, new Uint8Array([108, 115]));
      const socket = await back(conn);
      await expect(typed).rejects.toBeInstanceOf(EnvDown);
      expect(socket.frames).toHaveLength(0);
      conn.stop();
    });

    it("leaves a stream to the viewer that took its id over when the one before lets go", async () => {
      const conn = new Connection("vps", endpoint, true);
      const socket = await online(conn);
      const before = vi.fn();
      const after = vi.fn();
      const closeBefore = conn.openStream(3, before);
      conn.openStream(3, after);
      closeBefore();
      const frame = new Uint8Array([3, 0, 0, 0, 104, 105]);
      socket.onmessage?.({ data: frame.buffer });
      expect(after).toHaveBeenCalledTimes(1);
      expect(before).not.toHaveBeenCalled();
      conn.stop();
    });

    it("does not come up when stopped while it dials", async () => {
      const conn = new Connection("vps", endpoint, true);
      const hello = vi.fn();
      const changed = vi.fn();
      conn.onHello = hello;
      const opened = conn.connect();
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      const socket = latest();
      socket.dead = true;
      socket.open();
      conn.stop();
      expect(socket.readyState).toBe(3);

      conn.onChange = changed;
      socket.hello();
      await expect(opened).rejects.toBeInstanceOf(EnvDown);
      expect(conn.ready).toBe(false);
      expect(hello).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(FakeSocket.instances).toHaveLength(1);
      expect(socket.sent.some((frame) => frame.includes('"method":"ping"'))).toBe(false);
    });

    it("drops what was queued to type when stopped", async () => {
      const conn = new Connection("vps", endpoint, true);
      const typed = conn.writeStream(3, new Uint8Array([1]));
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
      conn.stop();
      await expect(typed).rejects.toBeInstanceOf(EnvDown);
    });
  });

  const sentBy = (socket: FakeSocket) => socket.sent.flatMap((text) => (JSON.parse(text) as { method?: string }).method ?? []);
  const lists = (conn: Connection) => [conn.request("session_list", { workspaceId: "a" }), conn.request("session_list", { workspaceId: "b" })];

  it("reads all it needs as it connects in one call, again on each socket", async () => {
    const conn = new Connection("local", endpoint);
    for (const socket of [1, 2]) {
      const reads = lists(conn);
      await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(socket));
      latest().open();
      latest().hello("b", ["window_snapshot"]);
      await vi.waitFor(() => expect(sentBy(latest())).toEqual(["window_snapshot"]));
      const { id } = JSON.parse(latest().sent.at(-1) ?? "") as { id: number };
      latest().onmessage?.({ data: JSON.stringify({ id, ok: true, result: { workspaces: [], sessions: { a: [], b: [{ id: "s" }] }, processes: {}, settings: [] } }) });
      expect(await Promise.all(reads)).toEqual([[], [{ id: "s" }]]);
      if (socket === 1) latest().close();
    }
    conn.stop();
  });

  it("reads one by one from a daemon that has no such call", async () => {
    const conn = new Connection("local", endpoint);
    const reads = lists(conn);
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    latest().open();
    latest().hello("b");
    await vi.waitFor(() => expect(sentBy(latest())).toEqual(["session_list", "session_list"]));
    conn.stop();
    await Promise.allSettled(reads);
  });
});
