import type { Event, Hello, Response, WindowSnapshot } from "../protocol";
import { errorText, loud, trace } from "../trace";
import { CallTimeout, deadlineFor, type Deadline } from "./deadlines";
import { Snapshot } from "./snapshot";

type Listener = (event: string, payload: unknown) => void;
type Endpoint = { url: string; token: string };

const CLOSED_CAP = 1024;
const BUFFER_MAX_BYTES = 256 * 1024;
const WRITE_CAP = 256;
const PING_EVERY_MS = 5_000;
const PING_TIMEOUT_MS = 15_000;
/** From `new WebSocket` to the daemon's hello. A tailnet peer that is off never answers the SYN. */
const OPEN_TIMEOUT_MS = 8_000;
const BACKOFF_MIN_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/**
 * `connecting` is the first attempt, a manual reconnect, or the retry right
 * after a live socket dropped. Once an attempt fails the link is `offline`,
 * and the retries behind it do not flip it back until one succeeds.
 */
export type ConnStatus = "connecting" | "online" | "offline";

/**
 * One WebSocket to one daemon. The window's daemon and each remote are one of
 * these; stream ids are only unique inside a single connection.
 */
export class Connection {
  status: ConnStatus = "connecting";
  latency: number | null = null;
  /** When (ms since the epoch) the daemon last answered: any message, or a heartbeat. Null until the first. */
  lastSeen: number | null = null;
  protocol: number | null = null;
  version: string | null = null;
  /** The id this machine gives itself, and what its daemon can do; none from one too old to say. */
  node: string | null = null;
  caps: string[] = [];
  /** All that can be asked of it. Null from one too old to say, and before the first hello. */
  methods: ReadonlySet<string> | null = null;
  /** Why the last attempt failed, in words for Settings. Cleared once online. */
  error: string | null = null;
  /** Set when this daemon speaks a protocol the local one does not. */
  mismatch = false;
  onChange: (() => void) | null = null;
  onEvent: Listener | null = null;
  /** Fired when a socket that had already been up comes back, not on the first open. */
  onReconnect: (() => void) | null = null;
  onHello: ((hello: Hello) => void) | null = null;

  /** Has been online at least once since the window opened. */
  ever = false;

  private socket: WebSocket | null = null;
  /** The socket of the attempt in flight, before its hello: `stop` closes it too. */
  private dialing: WebSocket | null = null;
  /** The run of the daemon the last socket spoke to, from its hello. Null before the first, or from a daemon that does not say. */
  private boot: string | null = null;
  private opened: Promise<void> | null = null;
  private stopped = false;
  private delay = BACKOFF_MIN_MS;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private ping: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setTimeout> | null = null;
  /** What this socket's daemon says at once of all a window reads as it connects. Null from one that has no such answer. */
  private snapshot: Snapshot | null = null;
  private readonly pending = new Map<
    number,
    {
      method: string;
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();
  /** When (performance.now) a call of each method last got its answer, for deadlines that count from progress. */
  private readonly answeredBy = new Map<string, number>();
  /** Requests turned away while offline since the last one traced: one line per episode, not per call. */
  private refused = 0;
  /**
   * When (performance.now) the daemon last answered a call on this socket. Not
   * `lastSeen`: a daemon that pushes events but answers nothing is not alive.
   */
  private answeredAt = -Infinity;
  private attempts = 0;
  private openedAt = 0;
  private readonly streams = new Map<number, (bytes: Uint8Array) => void>();
  private readonly buffered = new Map<number, Uint8Array[]>();
  private readonly bufferedBytes = new Map<number, number>();
  private readonly closed = new Set<number>();
  private readonly closedOrder: number[] = [];
  private readonly writes: Array<{ id: number; bytes: Uint8Array; resolve: () => void; reject: (error: Error) => void }> = [];

  /**
   * `failFast`: a request made while the link is offline rejects at once with
   * `EnvDown` instead of waiting on an attempt. Remotes set it; the window's
   * own daemon waits, since the app brings that one back.
   */
  constructor(
    readonly envId: string,
    private readonly endpoint: () => Promise<Endpoint>,
    private readonly failFast = false,
  ) {}

  get ready(): boolean {
    return this.socket?.readyState === WebSocket.OPEN && this.status === "online";
  }

  connect(): Promise<void> {
    if (this.stopped) return Promise.reject(new EnvDown(this.envId));
    if (!this.opened) {
      this.clearRetry();
      this.opened = this.open().catch((error: unknown) => {
        this.opened = null;
        // A link stopped on purpose is gone: nothing to say about it, nothing to revive.
        if (!this.stopped) this.fail(error instanceof Error ? error.message : String(error));
        this.schedule();
        throw error instanceof Error ? error : new Error(String(error));
      });
    }
    return this.opened;
  }

  /** Drop the socket and open again now, instead of waiting out the backoff. */
  wake(): void {
    if (this.stopped) return;
    this.delay = BACKOFF_MIN_MS;
    this.clearRetry();
    this.setStatus("connecting");
    const ws = this.socket;
    if (ws) this.hangUp(ws);
    else if (!this.opened) void this.connect().catch(() => {});
  }

  stop(): void {
    this.stopped = true;
    this.clearRetry();
    this.clearPing();
    const socket = this.socket;
    const dialing = this.dialing;
    this.socket = null;
    this.dialing = null;
    this.opened = null;
    socket?.close();
    dialing?.close();
    this.failPending(new EnvDown(this.envId));
    this.dropWrites();
  }

  request<T>(method: string, params: object = {}): Promise<T> {
    const ask = () => this.send<T>(method, (ws, id) => ws.send(JSON.stringify({ id, method, params })));
    return this.reach(method, () => {
      const held = this.snapshot?.answer(method, params as Record<string, unknown>);
      return held ? held.then((found) => (found ? (found.value as T) : ask())) : ask();
    });
  }

  /**
   * One piece of an upload, raw bytes in a binary frame instead of base64 in
   * JSON: a quarter less on the wire and no encoding at either end. The daemon
   * answers it like a request, so it settles like one.
   */
  uploadPiece(upload: string, offset: number, bytes: Uint8Array): Promise<unknown> {
    return this.reach("upload_piece", () => this.send("upload_piece", (ws, id) => ws.send(uploadFrame(id, upload, offset, bytes))));
  }

  /** Runs `then`, which sends `method`, once the link is up. */
  private reach<T>(method: string, then: () => Promise<T>): Promise<T> {
    if (this.mismatch) return Promise.reject(new Error("This machine can’t be reached."));
    if (this.failFast && this.status === "offline" && !this.opened) {
      // The method and the machine, never the params.
      if (this.refused++ === 0) trace.warn("request.machine_down", { machine: this.envId, method });
      this.kick();
      return Promise.reject(new EnvDown(this.envId));
    }
    // An attempt that fails is the machine being down, to whoever was calling it: they try again on that.
    const failed = (error: unknown): never => {
      throw error instanceof EnvDown ? error : new EnvDown(this.envId, error);
    };
    return this.connect().then(then, failed);
  }

  private send<T>(method: string, send: (ws: WebSocket, id: number) => void): Promise<T> {
    const ws = this.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new EnvDown(this.envId));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const deadline = deadlineFor(method);
      const timer = deadline ? this.armDeadline(id, method, deadline, performance.now()) : null;
      this.pending.set(id, { method, resolve: (value) => resolve(value as T), reject, timer });
      try {
        send(ws, id);
      } catch (error) {
        this.settle(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /**
   * `replay` false drops what arrived before: a viewer about to attach gets
   * its bytes from the daemon's ring, from a known offset, and a buffer that
   * starts wherever the frames happened to start would paint ahead of it.
   */
  openStream(id: number, onBytes: (bytes: Uint8Array) => void, replay = true): () => void {
    this.closed.delete(id);
    this.streams.set(id, onBytes);
    const queue = this.buffered.get(id);
    if (queue) {
      this.buffered.delete(id);
      this.bufferedBytes.delete(id);
      if (replay) for (const chunk of queue) onBytes(chunk);
    }
    return () => {
      // The id went on to another viewer: it is theirs now, open, with their bytes.
      const holder = this.streams.get(id);
      if (holder !== undefined && holder !== onBytes) return;
      this.streams.delete(id);
      this.buffered.delete(id);
      this.bufferedBytes.delete(id);
      this.markClosed(id);
    };
  }

  writeStream(id: number, bytes: Uint8Array): Promise<void> {
    const ws = this.socket;
    if (ws && this.ready) {
      this.sendFrame(ws, id, bytes);
      return Promise.resolve();
    }
    if (this.writes.length >= WRITE_CAP) return Promise.reject(new EnvDown(this.envId));
    return new Promise((resolve, reject) => {
      this.writes.push({ id, bytes, resolve, reject });
      void this.connect().catch(() => {});
    });
  }

  /**
   * Resolves on the daemon's hello, not on the socket's open: a token the
   * daemon refuses closes the socket before it, and that is a failure.
   */
  private async open(): Promise<void> {
    const attempt = ++this.attempts;
    let endpoint: Endpoint;
    try {
      endpoint = await this.endpoint();
    } catch (error) {
      if (loud(attempt)) trace.warn("socket.no_endpoint", { machine: this.envId, attempt, error: errorText(error) });
      throw error;
    }
    if (this.stopped) throw new EnvDown(this.envId);
    const started = performance.now();
    if (loud(attempt)) trace.info("socket.connect", { machine: this.envId, attempt, host: hostOf(endpoint.url) });
    await new Promise<void>((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(endpoint.url);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      this.dialing = ws;
      ws.binaryType = "arraybuffer";
      let authed = false;
      let settled = false;
      const settle = (error?: Error) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        if (this.dialing === ws) this.dialing = null;
        if (error) reject(error);
        else resolve();
      };
      const timer = globalThis.setTimeout(() => {
        if (loud(attempt)) trace.warn("socket.timeout", { machine: this.envId, attempt, waited_ms: OPEN_TIMEOUT_MS });
        settle(new Error(`No answer from ${hostOf(endpoint.url)}`));
        ws.close();
      }, OPEN_TIMEOUT_MS);

      ws.onopen = () => {
        ws.send(JSON.stringify({ auth: endpoint.token }));
      };
      ws.onerror = () => {
        if (loud(attempt)) trace.warn("socket.error", { machine: this.envId, attempt, host: hostOf(endpoint.url) });
        settle(new Error(`Could not reach ${hostOf(endpoint.url)}`));
      };
      ws.onmessage = (event) => {
        const hello = !authed && typeof event.data === "string" ? helloOf(event.data) : null;
        if (hello) {
          authed = true;
          // Stopped while it dialed: a hello now would bring back a link nobody holds.
          if (this.stopped) {
            settle(new EnvDown(this.envId));
            ws.close();
            return;
          }
          this.adopt(ws, Math.round(performance.now() - started), attempt, hello);
          settle();
        }
        if (this.socket === ws) this.onMessage(event);
      };
      ws.onclose = (event?: CloseEvent) => {
        if (!authed) {
          if (loud(attempt)) trace.warn("socket.refused", { machine: this.envId, attempt, code: event?.code, settled });
          settle(new Error(settled ? "Connection closed" : "The machine refused the token"));
          return;
        }
        this.detach(ws, event);
      };
    });
  }

  /**
   * The link on `ws` is over: its calls fail, and a retry follows. Once per
   * socket; what it sends after is ignored, since it is no longer `socket`.
   */
  private detach(ws: WebSocket, event?: CloseEvent) {
    if (this.socket !== ws) return;
    trace.warn("socket.closed", {
      machine: this.envId,
      code: event?.code,
      clean: event?.wasClean,
      up_ms: Math.round(performance.now() - this.openedAt),
      retry: !this.stopped,
    });
    this.socket = null;
    this.opened = null;
    this.clearPing();
    this.failPending(new EnvDown(this.envId));
    // Queued as the socket was closing, behind frames that may be lost with it: it would be the end of a line without its middle.
    this.dropWrites();
    if (this.stopped) return;
    // A live link that drops gets one quick try before it reads as offline.
    this.delay = BACKOFF_MIN_MS;
    this.setStatus("connecting");
    this.schedule();
  }

  /**
   * Gives up on a socket now. Its `onclose` can come much later, or not at all
   * after a sleep or a change of network; the link does not wait on it.
   */
  private hangUp(ws: WebSocket) {
    this.detach(ws);
    ws.close();
  }

  private adopt(ws: WebSocket, took: number, attempt: number, hello: Hello) {
    const again = this.ever;
    // Stream ids start over with the daemon: what was queued for the old ones
    // could reach another terminal. A daemon that does not say its run could be
    // a new one.
    const sameRun = again && hello.boot !== undefined && hello.boot === this.boot;
    this.boot = hello.boot ?? null;
    if (again && !sameRun) this.forgetStreams();
    this.openedAt = performance.now();
    this.refused = 0;
    this.answeredAt = -Infinity;
    this.attempts = 0;
    trace.info(again ? "socket.reconnected" : "socket.open", {
      machine: this.envId,
      attempt,
      took_ms: took,
      version: this.version ?? undefined,
    });
    this.socket = ws;
    this.ever = true;
    this.delay = BACKOFF_MIN_MS;
    this.error = null;
    this.setStatus("online");
    this.flushWrites();
    this.armPing();
    // A machine that was down when the window opened comes up for the first
    // time after failed attempts: what tried it meanwhile resyncs like after a drop.
    if (again || attempt > 1) this.onReconnect?.();
  }

  /** The daemon is another run: drop what this side keeps by its old stream ids. */
  private forgetStreams() {
    this.dropWrites();
    this.buffered.clear();
    this.bufferedBytes.clear();
    this.closed.clear();
    this.closedOrder.length = 0;
  }

  /** Queued keystrokes that will not be sent: their writers hear the machine was down. */
  private dropWrites() {
    const dropped = this.writes.splice(0);
    for (const item of dropped) item.reject(new EnvDown(this.envId));
  }

  private fail(reason: string) {
    this.error = reason;
    this.latency = null;
    if (this.status === "offline") this.onChange?.();
    else this.setStatus("offline");
  }

  private schedule() {
    if (this.stopped || this.retry !== null) return;
    const wait = this.delay;
    this.delay = Math.min(Math.max(this.delay, BACKOFF_MIN_MS) * 2, BACKOFF_MAX_MS);
    if (loud(this.attempts))
      trace.info("socket.retry", {
        machine: this.envId,
        in_ms: wait,
        error: this.error ? errorText(this.error) : undefined,
      });
    this.retry = globalThis.setTimeout(() => {
      this.retry = null;
      if (this.stopped || this.socket || this.opened) return;
      void this.connect().catch(() => {});
    }, wait);
  }

  /** A request found the link down: try again soon, without waiting out a long backoff. */
  private kick() {
    if (this.retry === null || this.delay <= 2_000) return;
    this.clearRetry();
    this.delay = 1_000;
    this.schedule();
  }

  private clearRetry() {
    if (this.retry !== null) globalThis.clearTimeout(this.retry);
    this.retry = null;
  }

  private setStatus(next: ConnStatus) {
    if (this.status === next) return;
    this.status = next;
    if (next !== "online") this.latency = null;
    this.onChange?.();
  }

  private failPending(error: Error) {
    for (const waiter of this.pending.values()) {
      if (waiter.timer !== null) globalThis.clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  /** Takes call `id` out of `pending`, its deadline with it. */
  private settle(id: number) {
    const waiter = this.pending.get(id);
    if (!waiter) return undefined;
    this.pending.delete(id);
    if (waiter.timer !== null) globalThis.clearTimeout(waiter.timer);
    return waiter;
  }

  /**
   * Gives up on call `id` once `deadline` passes. A deadline that counts from
   * progress looks again when it is due: another call of the method answered
   * since `since` moves it on, the way the heartbeat waits behind an upload.
   */
  private armDeadline(id: number, method: string, deadline: Deadline, since: number): ReturnType<typeof setTimeout> {
    return globalThis.setTimeout(() => {
      const waiter = this.pending.get(id);
      if (!waiter) return;
      if (deadline.progress) {
        const last = Math.max(since, this.answeredBy.get(method) ?? -Infinity);
        const left = last + deadline.ms - performance.now();
        if (left > 0) {
          waiter.timer = this.armDeadline(id, method, deadline, last);
          return;
        }
      }
      this.settle(id);
      trace.warn("request.timeout", { machine: this.envId, method, waited_ms: deadline.ms });
      waiter.reject(new CallTimeout(method));
    }, Math.max(0, since + deadline.ms - performance.now()));
  }

  private onMessage(event: MessageEvent) {
    this.lastSeen = Date.now();
    if (typeof event.data !== "string") {
      const bytes = new Uint8Array(event.data as ArrayBuffer);
      if (bytes.byteLength < 4) return;
      const id = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
      const payload = bytes.subarray(4);
      if (this.closed.has(id)) return;
      const handler = this.streams.get(id);
      if (handler) {
        handler(payload);
        return;
      }
      const queue = this.buffered.get(id) ?? [];
      let size = this.bufferedBytes.get(id) ?? 0;
      while (queue.length > 0 && size + payload.byteLength > BUFFER_MAX_BYTES) {
        const old = queue.shift();
        if (!old) break;
        size -= old.byteLength;
      }
      if (size + payload.byteLength > BUFFER_MAX_BYTES) return;
      queue.push(payload);
      this.buffered.set(id, queue);
      this.bufferedBytes.set(id, size + payload.byteLength);
      return;
    }

    const message = JSON.parse(event.data) as Response | Event;
    if ("event" in message && message.event) {
      if (message.event === "hello") {
        const hello = message.payload as Hello;
        this.protocol = hello.protocol;
        this.version = hello.version;
        this.node = hello.node ?? null;
        this.caps = hello.caps ?? [];
        this.methods = hello.methods ? new Set(hello.methods) : null;
        this.snapshot = this.methods?.has("window_snapshot")
          ? new Snapshot(() => this.send<WindowSnapshot>("window_snapshot", (ws, id) => ws.send(JSON.stringify({ id, method: "window_snapshot", params: {} }))))
          : null;
        this.onHello?.(hello);
        this.onChange?.();
      }
      this.snapshot?.heard(message.event);
      this.onEvent?.(message.event, message.payload);
      return;
    }
    if (!("id" in message)) return;
    const waiter = this.settle(message.id);
    if (!waiter) return;
    this.answeredAt = performance.now();
    this.answeredBy.set(waiter.method, this.answeredAt);
    if (message.ok) waiter.resolve(message.result);
    else {
      // The method and why; the params stay out (a pty_write carries keystrokes).
      trace.warn("request.failed", {
        machine: this.envId,
        method: waiter.method,
        error: errorText(message.error ?? "Request failed"),
      });
      waiter.reject(new Error(message.error ?? "Request failed"));
    }
  }

  private markClosed(id: number) {
    if (this.closed.has(id)) return;
    this.closed.add(id);
    this.closedOrder.push(id);
    if (this.closedOrder.length > CLOSED_CAP) {
      const old = this.closedOrder.shift();
      if (old !== undefined) this.closed.delete(old);
    }
  }

  private sendFrame(ws: WebSocket, id: number, bytes: Uint8Array) {
    const frame = new Uint8Array(4 + bytes.byteLength);
    new DataView(frame.buffer).setUint32(0, id, true);
    frame.set(bytes, 4);
    ws.send(frame);
  }

  private flushWrites() {
    const ws = this.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    while (this.writes.length) {
      const item = this.writes.shift();
      if (!item) break;
      this.sendFrame(ws, item.id, item.bytes);
      item.resolve();
    }
  }

  private armPing() {
    this.clearPing();
    // The browser cannot send a WebSocket ping frame. An RPC round trip is the
    // same signal, and its duration is the latency the UI shows.
    if (typeof window === "undefined") return;
    this.beat();
    this.ping = globalThis.setInterval(() => this.beat(), PING_EVERY_MS);
  }

  private beat() {
    const ws = this.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.mismatch || this.pingTimer !== null) return;
    const started = performance.now();
    // A ping can wait behind an upload's pieces for seconds while every one of
    // them is answered: a busy link is not a dead one. It is given up on only
    // `PING_TIMEOUT_MS` after the last call it answered, never later.
    const expire = () => {
      const quiet = performance.now() - this.answeredAt;
      if (this.socket === ws && quiet < PING_TIMEOUT_MS) {
        timer = globalThis.setTimeout(expire, PING_TIMEOUT_MS - quiet);
        this.pingTimer = timer;
        return;
      }
      this.pingTimer = null;
      if (this.socket === ws) {
        trace.warn("socket.ping_timeout", { machine: this.envId, waited_ms: PING_TIMEOUT_MS });
        this.hangUp(ws);
      }
    };
    let timer = globalThis.setTimeout(expire, PING_TIMEOUT_MS);
    this.pingTimer = timer;
    void this.request("ping", {})
      .then(() => {
        const latency = Math.round(performance.now() - started);
        this.lastSeen = Date.now();
        this.latency = latency;
        // Each heartbeat moves lastSeen, so the links republish with it.
        this.onChange?.();
      })
      .catch(() => {})
      .finally(() => {
        if (this.pingTimer === timer) {
          globalThis.clearTimeout(timer);
          this.pingTimer = null;
        }
      });
  }

  private clearPing() {
    if (this.ping !== null) globalThis.clearInterval(this.ping);
    this.ping = null;
    if (this.pingTimer !== null) globalThis.clearTimeout(this.pingTimer);
    this.pingTimer = null;
  }
}

/** The binary stream id upload pieces travel on; pty streams start at 1. */
export const UPLOAD_STREAM = 0;

/**
 * An upload piece on the wire, little endian: u32 stream id `UPLOAD_STREAM`,
 * u32 request id (the counter JSON calls use, so the daemon's JSON answer finds
 * its waiter), u64 offset in the file, u8 length of the upload id, the id in
 * ASCII, then the piece's bytes to the end of the frame.
 */
export function uploadFrame(requestId: number, upload: string, offset: number, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode(upload);
  if (name.byteLength > 255) throw new Error("Upload id is too long");
  const head = 17 + name.byteLength;
  const frame = new Uint8Array(head + bytes.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, UPLOAD_STREAM, true);
  view.setUint32(4, requestId, true);
  view.setBigUint64(8, BigInt(offset), true);
  frame[16] = name.byteLength;
  frame.set(name, 17);
  frame.set(bytes, head);
  return frame;
}

/** A remote that is down, distinct from a request the daemon refused. */
export class EnvDown extends Error {
  /** `cause` is why it could not be reached, when an attempt said so: its message is the one shown. */
  constructor(readonly envId: string, cause?: unknown) {
    super(cause instanceof Error ? cause.message : "That machine is off", { cause });
    this.name = "EnvDown";
  }
}

function helloOf(data: string): Hello | null {
  try {
    const message = JSON.parse(data) as { event?: unknown; payload?: Hello };
    return message.event === "hello" ? (message.payload ?? { protocol: 0, version: "" }) : null;
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
