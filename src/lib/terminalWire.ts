import { client } from "./client";
import { linkOf, onConnected, subscribeLinks } from "./client/registry";
import type { PtyAttached, PtySpawn } from "./protocol";
import { Typing, type Typed, type Unsent } from "./terminalTyped";

/** What its machine says when nothing runs under that id. */
const NONE = "Terminal is not running";
/** Before a machine that did not say how a terminal is, is asked again. */
const AGAIN = 1000;

/** A terminal on a machine. `route`: a pane's id that names that machine, which its stream is sent by (client/route.ts). */
export type Place = { id: string; envId: string; route: string };

/** How it was found: still up, over with that code, or not there at all, as after its machine restarted. */
export type Found = { is: "up" } | { is: "ended"; code: number | null } | { is: "none" };

export type Heard = {
  /** What follows starts at `start` of all it has printed. Up to `old` it is from before this window opened it. `cut`: what was before was let go. */
  from: (at: { start: number; old: number; cut: boolean }) => void;
  bytes: (bytes: Uint8Array) => void;
  /** Back from a lost connection, and it is not up. */
  lost: (found: Exclude<Found, { is: "up" }>) => void;
  /** Back from a lost connection, and up. */
  back?: () => void;
  /** Typed over a connection that was lost, and let go. */
  unsent?: (what: Unsent) => void;
};

export type Wire = ReturnType<typeof wire>;

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

/** The two ways between this window and a program in a terminal that its machine holds. */
export function wire({ id, envId, route }: Place, heard: Heard) {
  /** The stream its bytes come on, and how much of all it printed has come. */
  let stream: number | null = null;
  let come = 0;
  let stop = () => {};
  let turn = 0;

  const ask = <T>(method: string, params: object) => client.request<T>(method, { id, ...params }, envId);
  // crewd takes what comes on a connection in its order: once it answers, all that was sent before is with it.
  const typing = new Typing(
    (bytes) => void client.writeStream(stream!, bytes, route).catch(() => {}),
    () => client.request("ping", {}, envId),
    (what) => heard.unsent?.(what),
  );

  function listen(to: number, from: number, early: boolean) {
    stop();
    stream = to;
    come = from;
    stop = client.openStream(
      to,
      (bytes) => {
        come += bytes.length;
        heard.bytes(bytes);
      },
      route,
      early,
    );
  }

  /** Takes up what it prints from there on. `own`: this window started it just now. `grid`: the size it is shown in. */
  async function attach(from = 0, own = false, grid = { cols: 80, rows: 24 }): Promise<Found | null> {
    const mine = ++turn;
    let at: PtyAttached;
    let to = stream;
    /** An older crewd names no stream but to who opens it. */
    let named: number | null;
    try {
      at = await ask<PtyAttached>("pty_attach", { from });
      named = at.stream ?? null;
      if (!at.ended && named === null && to === null) to = await ask<number>("pty_spawn", { cwd: "", command: [], ...grid, reuse: true } satisfies Omit<PtySpawn, "id">);
    } catch (failure) {
      if (messageOf(failure) !== NONE) throw failure;
      return mine === turn ? (close(), { is: "none" }) : null;
    }
    if (mine !== turn) return null;
    if (at.ended) return close(), { is: "ended", code: at.ended.code };
    // Another program by the same name, started from another window: it is read from its own start.
    if (from > 0 && (at.emitted < from || (named !== null && named !== stream))) {
      typing.forget();
      typing.away();
      return attach(0);
    }
    listen(named ?? to!, at.start, named === null);
    heard.from({ start: at.start, old: from === 0 && !own ? at.emitted : at.start, cut: at.start > from });
    typing.back();
    return { is: "up" };
  }

  // Until its machine says that the stream is still its own, what is typed waits: it may be another terminal's by then.
  const offLinks = subscribeLinks(() => {
    if (stream !== null && linkOf(envId)?.status !== "online") typing.away();
  });
  const offConnected = onConnected((from) => {
    if (from !== envId || stream === null) return;
    typing.away();
    takeUp();
  });
  const takeUp = () =>
    void attach(come).then(
      (found) => {
        if (found?.is === "up") heard.back?.();
        else if (found) heard.lost(found);
      },
      () => {
        // Gone again before it said, the next connection asks. One that only took too long is asked again: what is typed waits for it.
        const mine = turn;
        setTimeout(() => mine === turn && stream !== null && linkOf(envId)?.status === "online" && takeUp(), AGAIN);
      },
    );

  /** Nothing more is heard of it. It runs on. */
  function close() {
    turn++;
    stop();
    stop = () => {};
    stream = null;
    typing.forget();
  }

  return {
    attach: (grid: { cols: number; rows: number }) => attach(0, false, grid),
    async spawn(as: Omit<PtySpawn, "id">): Promise<Found | null> {
      close();
      const mine = turn;
      const to = await ask<number>("pty_spawn", as);
      if (mine !== turn) return null;
      // What it prints before it is attached to comes again then.
      listen(to, 0, false);
      const found = await attach(0, true);
      if (found && found.is !== "up") heard.lost(found);
      return found;
    },
    write(piece: Typed) {
      if (stream !== null) typing.type(piece);
    },
    resize: (cols: number, rows: number) => void ask("pty_resize", { cols, rows }).catch(() => {}),
    /** So much of all it printed is read. */
    ack: (processed: number) => void ask("pty_ack", { processed }).catch(() => {}),
    kill: () => ask<void>("pty_kill", {}),
    close() {
      offLinks();
      offConnected();
      close();
    },
  };
}
