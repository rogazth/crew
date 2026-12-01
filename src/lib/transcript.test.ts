import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "./protocol";

const request = vi.fn();
const on = vi.fn();
const onReconnect = vi.fn();
vi.mock("./client", () => ({ client: { request, on, onReconnect } }));
/** Which machine the window believes holds a session. */
const envOfSession = vi.fn((_id: string) => "local");
vi.mock("./client/registry", () => ({ envOfSession: (id: string) => envOfSession(id) }));

/** The one the bridge registered for "transcript-apply". */
function remote(): (payload: unknown) => void {
  const hook = on.mock.calls.find(([event]) => event === "transcript-apply");
  if (!hook) throw new Error("the bridge never subscribed");
  return hook[1] as (payload: unknown) => void;
}

/** What `transcript.ts` opens a chat with. */
const PAGE = 80;

function page(blocks: Block[], seq: number, options: { from?: number; more?: boolean; working?: boolean } = {}) {
  const from = options.from ?? 1;
  return {
    blocks,
    fromPos: blocks.length > 0 ? from : 0,
    toPos: blocks.length > 0 ? from + blocks.length - 1 : 0,
    more: options.more ?? false,
    working: options.working ?? false,
    status: options.working ? "working" : "idle",
    seq,
  };
}

const said = (text: string): Block => ({ id: text, role: "assistant", text });

/** requestAnimationFrame, run by hand, so a test can say when a frame happened. */
let frames: Array<() => void> = [];

async function load(id: string) {
  const transcript = await import("./transcript");
  await transcript.load(id);
  return transcript;
}

beforeEach(() => {
  vi.resetModules();
  request.mockReset();
  on.mockReset();
  onReconnect.mockReset();
  envOfSession.mockReset();
  envOfSession.mockReturnValue("local");
  frames = [];
  // The store paints through window, and vitest runs this file in node.
  vi.stubGlobal("window", {
    requestAnimationFrame: (fn: () => void) => {
      frames.push(fn);
      return frames.length;
    },
    cancelAnimationFrame: (handle: number) => {
      frames[handle - 1] = () => undefined;
    },
  });
});

function paint() {
  const queued = frames;
  frames = [];
  for (const frame of queued) frame();
}

describe("a confirmation card older than the page", () => {
  const card: Block = {
    id: "card",
    role: "system",
    text: "Waiting for the user to confirm: change its description",
    kind: "note",
    confirm: { id: "c1", kind: "description", action: "set", body: "New.", before: "Old.", state: "pending" },
  };

  it("comes with the page, stays while it waits and goes once it is answered", async () => {
    request.mockResolvedValue({ ...page([said("last")], 9, { from: 300, more: true }), waiting: [card] });
    const transcript = await load("s1");
    expect(transcript.read("s1").blocks.map((b) => b.id)).toEqual(["last"]);
    expect(transcript.read("s1").waitingCards.map((b) => b.id)).toEqual(["card"]);
    // The same list while nothing changed, so what is memoised on it holds.
    const held = transcript.read("s1").waitingCards;
    transcript.apply("s1", { type: "message.delta", text: "more" });
    paint();
    expect(transcript.read("s1").waitingCards).toBe(held);

    remote()({ sessionId: "s1", seq: 10, event: { type: "confirm.resolved", confirmId: "c1", state: "applied", text: "Description changed" } });
    paint();
    expect(transcript.read("s1").waitingCards).toEqual([]);
  });

  it("is not said twice when the page holds it", async () => {
    request.mockResolvedValue({ ...page([card], 9), waiting: [card] });
    const transcript = await load("s1");
    expect(transcript.read("s1").waitingCards).toEqual([]);
  });
});

describe("transcript", () => {
  it("opens a thread from the daemon and publishes it once", async () => {
    request.mockResolvedValue(page([said("hello")], 4));
    const transcript = await load("s1");
    expect(transcript.read("s1").blocks).toHaveLength(1);
    expect(transcript.isReady("s1")).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("does not ask twice for a thread it already has", async () => {
    request.mockResolvedValue(page([], 0));
    const transcript = await load("s1");
    await transcript.load("s1");
    expect(request).toHaveBeenCalledTimes(1);
  });

  // A restored tab of a remote workspace was read ahead before its session was
  // listed: the call went to this Mac's daemon, which answered with nothing,
  // and the chat stayed empty until a new message forced a resync.
  it("reads a thread again once its session turns out to live on another machine", async () => {
    request.mockResolvedValue(page([], 0));
    const transcript = await load("s1");
    expect(transcript.read("s1").blocks).toHaveLength(0);

    envOfSession.mockReturnValue("falcon");
    request.mockResolvedValue(page([said("from the remote")], 40));
    await transcript.load("s1");
    expect(request).toHaveBeenCalledTimes(2);
    expect(transcript.read("s1").blocks[0]?.text).toBe("from the remote");

    await transcript.load("s1");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("asks again on the next open when the first read failed", async () => {
    request.mockRejectedValueOnce(new Error("machine down"));
    const transcript = await load("s1");
    expect(transcript.isReady("s1")).toBe(true);
    request.mockResolvedValue(page([said("back")], 3));
    await transcript.load("s1");
    expect(transcript.read("s1").blocks[0]?.text).toBe("back");
  });

  it("keeps what it had when the daemon refuses", async () => {
    request.mockResolvedValue(page([said("kept")], 1));
    const transcript = await load("s1");
    request.mockRejectedValueOnce(new Error("gone"));
    await transcript.reload("s1");
    expect(transcript.read("s1").blocks[0]?.text).toBe("kept");
  });

  it("applies the next event in sequence", async () => {
    request.mockResolvedValue(page([], 7));
    const transcript = await load("s1");
    remote()({ sessionId: "s1", seq: 8, event: { type: "message.delta", text: "hi" } });
    paint();
    expect(transcript.read("s1").blocks.at(-1)?.text).toBe("hi");
  });

  it("resyncs instead of guessing when an event is missing", async () => {
    request.mockResolvedValue(page([], 7));
    const transcript = await load("s1");
    request.mockResolvedValue(page([said("caught up")], 12));

    // seq 10 with 7 in hand: something was lost on the way.
    remote()({ sessionId: "s1", seq: 10, event: { type: "message.delta", text: "dropped" } });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(transcript.read("s1").blocks.at(-1)?.text).toBe("caught up");
  });

  it("ignores events for a thread nobody opened", async () => {
    await import("./transcript");
    const transcript = await import("./transcript");
    transcript.subscribe("s9", () => undefined);
    remote()({ sessionId: "s9", seq: 1, event: { type: "message.delta", text: "noise" } });
    paint();
    expect(transcript.read("s9").blocks).toHaveLength(0);
    expect(request).not.toHaveBeenCalled();
  });

  it("paints once for a burst of deltas", async () => {
    request.mockResolvedValue(page([], 0));
    const transcript = await load("s1");
    let paints = 0;
    transcript.subscribe("s1", () => (paints += 1));
    for (const text of ["a", "b", "c"]) {
      transcript.apply("s1", { type: "message.delta", text });
    }
    expect(paints).toBe(0);
    paint();
    expect(paints).toBe(1);
    expect(transcript.read("s1").blocks.at(-1)?.text).toBe("abc");
  });

  it("hands out a new snapshot object per paint, so React sees the change", async () => {
    request.mockResolvedValue(page([], 0));
    const transcript = await load("s1");
    const before = transcript.read("s1");
    transcript.apply("s1", { type: "message.delta", text: "x" });
    paint();
    expect(transcript.read("s1")).not.toBe(before);
  });

  it("forgets a thread and stops painting it", async () => {
    request.mockResolvedValue(page([said("old")], 1));
    const transcript = await load("s1");
    transcript.apply("s1", { type: "message.delta", text: "pending" });
    transcript.forget("s1");
    paint();
    expect(transcript.read("s1").blocks).toHaveLength(0);
    expect(transcript.isReady("s1")).toBe(false);
  });

  it("reloads every open thread when the socket comes back", async () => {
    request.mockResolvedValue(page([], 1));
    await load("s1");
    const reconnect = onReconnect.mock.calls[0]?.[0] as () => void;
    request.mockClear();
    reconnect();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  });
});

describe("the window", () => {
  it("opens on the last page and says there is more behind it", async () => {
    request.mockResolvedValue(page([said("recent")], 3, { from: 41, more: true }));
    const transcript = await load("s1");
    expect(transcript.read("s1").more).toBe(true);
    expect(request).toHaveBeenCalledWith("transcript_tail", { sessionId: "s1", limit: PAGE });
  });

  it("prepends the page before the one it holds", async () => {
    request.mockResolvedValue(page([said("recent")], 3, { from: 41, more: true }));
    const transcript = await load("s1");
    request.mockResolvedValue(page([said("older")], 3, { from: 21, more: true }));

    await transcript.loadEarlier("s1");
    expect(request).toHaveBeenLastCalledWith("transcript_tail", {
      sessionId: "s1",
      limit: PAGE,
      beforePos: 41,
    });
    expect(transcript.read("s1").blocks.map((block) => block.text)).toEqual(["older", "recent"]);
  });

  it("stops offering earlier messages once the first page is in", async () => {
    request.mockResolvedValue(page([said("recent")], 3, { from: 11, more: true }));
    const transcript = await load("s1");
    request.mockResolvedValue(page([said("first")], 3, { from: 1, more: false }));
    await transcript.loadEarlier("s1");
    expect(transcript.read("s1").more).toBe(false);
  });

  it("does not ask twice while a page is in flight", async () => {
    request.mockResolvedValue(page([said("recent")], 3, { from: 41, more: true }));
    const transcript = await load("s1");
    request.mockReset();
    request.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(page([said("older")], 3, { from: 21 })), 10)),
    );
    const first = transcript.loadEarlier("s1");
    await transcript.loadEarlier("s1");
    await first;
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing older when there is nothing older", async () => {
    request.mockResolvedValue(page([said("all of it")], 1));
    const transcript = await load("s1");
    request.mockClear();
    await transcript.loadEarlier("s1");
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the history a reader already opened when it resyncs", async () => {
    request.mockResolvedValue(page([said("a"), said("b")], 5, { from: 41, more: true }));
    const transcript = await load("s1");
    request.mockResolvedValue(page([said("older"), said("a"), said("b")], 5, { from: 21, more: true }));
    await transcript.loadEarlier("s1");

    request.mockClear();
    request.mockResolvedValue(page([said("older"), said("a"), said("b")], 9, { from: 21, more: true }));
    await transcript.reload("s1");
    // Three blocks in hand, so the resync must not shrink the window to one page.
    expect(request).toHaveBeenCalledWith("transcript_tail", { sessionId: "s1", limit: PAGE });
    expect(transcript.read("s1").blocks).toHaveLength(3);
  });
});

describe("focus", () => {
  it("takes the reader to a block already in the window", async () => {
    request.mockResolvedValue(page([said("a"), said("b"), said("c")], 2, { from: 10 }));
    const transcript = await load("s1");
    await transcript.focus("s1", 11);
    expect(transcript.read("s1").focusId).toBe("b");
  });

  it("walks history back until the hit is in hand", async () => {
    request.mockResolvedValue(page([said("recent")], 2, { from: 21, more: true }));
    const transcript = await load("s1");
    request.mockResolvedValue(page([said("wanted")], 2, { from: 20, more: true }));
    await transcript.focus("s1", 20);
    expect(transcript.read("s1").focusId).toBe("wanted");
  });

  it("gives up rather than walking a year of pages", async () => {
    request.mockResolvedValue(page([said("recent")], 2, { from: 5000, more: true }));
    const transcript = await load("s1");
    request.mockClear();
    let from = 5000;
    request.mockImplementation(() => Promise.resolve(page([said(`older${from}`)], 2, { from: (from -= 1), more: true })));
    await transcript.focus("s1", 1);
    // Five pages, then it stops and leaves them where it got to.
    expect(request).toHaveBeenCalledTimes(5);
    expect(transcript.read("s1").focusId).toBeNull();
  });

  it("walks as far as it is asked to, and stops at a page that brings nothing", async () => {
    request.mockResolvedValue(page([said("recent")], 2, { from: 5000, more: true }));
    const transcript = await load("s1");
    request.mockClear();
    let from = 5000;
    request.mockImplementation(() =>
      Promise.resolve(page([said(`older${from}`)], 2, { from: from > 4990 ? (from -= 1) : from, more: true })),
    );
    expect(await transcript.focus("s1", 1, Number.POSITIVE_INFINITY)).toBe(false);
    // Ten pages back, then one that did not move: asking again would only spin.
    expect(request).toHaveBeenCalledTimes(11);
  });

  it("drops a walk a newer focus replaced", async () => {
    request.mockResolvedValue(page([said("recent")], 2, { from: 50, more: true }));
    const transcript = await load("s1");
    let from = 50;
    request.mockImplementation(() => Promise.resolve(page([said(`older${from}`)], 2, { from: (from -= 1), more: true })));
    const far = transcript.focus("s1", 1, Number.POSITIVE_INFINITY);
    const near = transcript.focus("s1", 50);
    expect(await far).toBe(false);
    expect(await near).toBe(true);
    expect(transcript.read("s1").focusId).toBe("recent");
  });

  it("keeps the last line it was sent to, and moves it on the next hit", async () => {
    request.mockResolvedValue(page([said("a"), said("b")], 2, { from: 1 }));
    const transcript = await load("s1");
    await transcript.focus("s1", 1);
    expect(transcript.read("s1").focusId).toBe("a");
    // The chat scrolls once and leaves the mark; only another hit moves it.
    await transcript.focus("s1", 2);
    expect(transcript.read("s1").focusId).toBe("b");
  });
});

/**
 * Added by review. Nothing in production is changed; these are the cases the
 * suite above does not reach.
 */
describe("review: the window against live events", () => {
  it("focuses the line a search hit names, on a thread that was empty when it opened", async () => {
    // A brand new bot: the chat opens on an empty transcript, so the daemon
    // answers fromPos 0 (MessagePage::from_pos is 0 for an empty page), and
    // everything after it arrives as live events.
    request.mockResolvedValue(page([], 0));
    const transcript = await load("s1");
    for (const [n, text] of ["one", "two", "three"].entries()) {
      remote()({ sessionId: "s1", seq: n + 1, event: { type: "system.message", text } });
    }
    paint();
    expect(transcript.read("s1").blocks.map((block) => block.text)).toEqual(["one", "two", "three"]);

    // "two" is the second block of the transcript, so messages_search reports
    // pos 2 for it (pos is 1-based).
    await transcript.focus("s1", 2);
    const hit = transcript.read("s1").blocks.find((block) => block.id === transcript.read("s1").focusId);
    expect(hit?.text).toBe("two");
  });

  it("keeps the block a reader was looking at when a dropped event forces a resync", async () => {
    // A faithful stand-in for TranscriptHub::window, ceiling and all.
    const MAX_WINDOW = 500;
    const all = Array.from({ length: 1000 }, (_, n) => said(`line ${n + 1}`));
    request.mockImplementation((_method: string, args: { limit?: number; beforePos?: number }) => {
      const limit = Math.min(args.limit ?? 200, MAX_WINDOW);
      const end = args.beforePos === undefined ? all.length : Math.max(0, args.beforePos - 1);
      const start = Math.max(0, end - limit);
      const blocks = all.slice(start, end);
      return Promise.resolve({
        blocks,
        fromPos: blocks.length > 0 ? start + 1 : 0,
        toPos: blocks.length > 0 ? end : 0,
        more: start > 0,
        working: false,
        status: "idle",
        seq: 7,
      });
    });

    const transcript = await load("s1");
    await transcript.loadEarlier("s1");
    await transcript.loadEarlier("s1");
    // Two pages back from the tail, whatever a page is worth.
    const oldest = transcript.read("s1").blocks[0]?.text;
    expect(oldest).toBeDefined();

    // A transcript-apply event goes missing; the store resyncs. `reload` is
    // what applyRemote reaches for, so await it rather than racing it.
    await transcript.reload("s1");
    expect(transcript.read("s1").blocks[0]?.text).toBe(oldest);
  });
});
