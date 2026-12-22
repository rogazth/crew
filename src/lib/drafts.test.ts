import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDrafts, FIRST, inFront, parseDraft, putBack, sessionDraftKey, startDraftKey, type DraftJournal, type DraftStorage } from "./drafts";

const KEY = sessionDraftKey("s1");
const file = (path: string) => ({ name: path.split("/").pop() ?? path, path, kind: "file" as const });

/** The daemon's store: a map, with every call it took, and a switch that makes it refuse or stall. */
function fakeStorage(initial: Record<string, string> = {}) {
  const held = new Map(Object.entries(initial));
  const calls: string[] = [];
  let down = false;
  let gate: Promise<void> | null = null;
  let open = () => {};
  const answer = async () => {
    if (down) throw new Error("Crew daemon is not running");
    if (gate) await gate;
  };
  const storage: DraftStorage = {
    keys: async (prefix) => {
      await answer();
      return [...held.keys()].filter((key) => key.startsWith(prefix));
    },
    get: async (key) => {
      await answer();
      return held.get(key) ?? null;
    },
    set: async (key, value) => {
      calls.push(`set ${key}`);
      await answer();
      held.set(key, value);
    },
    delete: async (key) => {
      calls.push(`delete ${key}`);
      await answer();
      held.delete(key);
    },
  };
  return {
    storage,
    held,
    calls,
    text: (key: string) => parseDraft(held.get(key) ?? null)?.text,
    setDown: (next: boolean) => (down = next),
    /** Every call from now waits until `release`. */
    stall: () => {
      gate = new Promise((resolve) => (open = resolve));
    },
    release: () => {
      gate = null;
      open();
    },
  };
}

function fakeJournal(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const journal: DraftJournal = {
    read: () => [...items],
    set: (key, raw) => void items.set(key, raw),
    remove: (key) => void items.delete(key),
  };
  return { journal, items, text: (key: string) => parseDraft(items.get(key) ?? null)?.text };
}

const stored = (text: string, at: number, files: ReturnType<typeof file>[] = [], picked?: string[]) =>
  JSON.stringify({ text, files, ...(picked ? { picked } : {}), at });

/**
 * A window's drafts over a daemon and a journal. With nothing stored, the read at boot has already been
 * asked for, as `bootDrafts` does; with something stored, the test asks for it when it wants it.
 */
function setup(options: { held?: Record<string, string>; journal?: Record<string, string>; boot?: boolean } = {}) {
  const daemon = fakeStorage(options.held);
  const journal = fakeJournal(options.journal);
  let next = 0;
  const drafts = createDrafts({ storage: daemon.storage, journal: journal.journal, id: () => `m${(next += 1)}` });
  if (options.boot ?? (!options.held && !options.journal)) void drafts.hydrate();
  return { drafts, daemon, journal };
}

/** Lets the promises a write or a read left behind run. */
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("writing", () => {
  it("answers a read from memory at once, and stores the draft once the typing pauses", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "he" });
    drafts.write(KEY, { text: "hello" });
    expect(drafts.read(KEY).text).toBe("hello");
    expect(daemon.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(399);
    expect(daemon.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(daemon.calls).toEqual([`set ${KEY}`]);
    expect(parseDraft(daemon.held.get(KEY) ?? null)).toMatchObject({ text: "hello", files: [] });
  });

  it("starts the wait again with every keystroke", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "a" });
    await vi.advanceTimersByTimeAsync(300);
    drafts.write(KEY, { text: "ab" });
    await vi.advanceTimersByTimeAsync(300);
    expect(daemon.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(daemon.text(KEY)).toBe("ab");
  });

  it("writes what is waiting when the page is about to go", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "going" });
    drafts.write(startDraftKey("w1"), { text: "too" });
    drafts.flush();
    await settled();
    expect(daemon.text(KEY)).toBe("going");
    expect(daemon.text(startDraftKey("w1"))).toBe("too");
    // Nothing is left to write twice.
    drafts.flush();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(daemon.calls).toHaveLength(2);
  });

  it("deletes the key of a draft that became empty", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("old", 5) } });
    await drafts.hydrate();
    drafts.write(KEY, { text: "" });
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.calls).toEqual([`delete ${KEY}`]);
    expect(daemon.held.has(KEY)).toBe(false);
    expect(drafts.holds(KEY)).toBe(false);
  });

  it("deletes an emptied draft at once, without waiting for a pause", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "about to go" });
    await vi.advanceTimersByTimeAsync(400);
    drafts.write(KEY, { text: "" });
    await settled();
    expect(daemon.calls).toEqual([`set ${KEY}`, `delete ${KEY}`]);
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("takes spaces and line breaks alone for no draft: nothing is stored, and nothing is held", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "words" });
    await vi.advanceTimersByTimeAsync(400);
    drafts.write(KEY, { text: "  \n " });
    await settled();
    // The composer still shows what was typed.
    expect(drafts.read(KEY).text).toBe("  \n ");
    expect(drafts.holds(KEY)).toBe(false);
    expect(daemon.held.has(KEY)).toBe(false);
    expect(daemon.calls.filter((call) => call.startsWith("set"))).toHaveLength(1);
    drafts.write(KEY, { text: "  \n ", files: [file("/tmp/a.png")] });
    expect(drafts.holds(KEY)).toBe(true);
  });

  it("goes on typing and storing when the journal has no room", async () => {
    const daemon = fakeStorage();
    const full = () => {
      throw new Error("QuotaExceededError");
    };
    const drafts = createDrafts({ storage: daemon.storage, journal: { read: () => [], set: full, remove: full } });
    await drafts.hydrate();
    const pasted = "x".repeat(6_000_000);
    expect(() => drafts.write(KEY, { text: pasted })).not.toThrow();
    expect(drafts.read(KEY).text).toBe(pasted);
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe(pasted);
    const message = drafts.send(KEY);
    drafts.sent(KEY, message);
    await settled();
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("starts with no journal at all when it cannot be read", () => {
    const daemon = fakeStorage();
    const broken = () => {
      throw new Error("SecurityError");
    };
    const drafts = createDrafts({ storage: daemon.storage, journal: { read: broken, set: broken, remove: broken } });
    expect(drafts.read(KEY).text).toBe("");
  });

  it("keeps a draft of files alone, and the picks its text still names", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { files: [file("/tmp/a.png")] });
    drafts.write(KEY, { text: "see @docs/ ", picked: ["docs/", "gone/"] });
    await vi.advanceTimersByTimeAsync(400);
    expect(parseDraft(daemon.held.get(KEY) ?? null)).toMatchObject({ text: "see @docs/ ", files: [file("/tmp/a.png")], picked: ["docs/"] });
  });

  it("writes nothing for a change that changes nothing", async () => {
    const { drafts, daemon, journal } = setup();
    drafts.write(KEY, { text: "" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(daemon.calls).toEqual([]);
    expect(journal.items.size).toBe(0);
  });

  it("tells whoever listens of each change, and hands back the same draft until it changes", () => {
    const { drafts } = setup();
    const heard = vi.fn();
    const stop = drafts.subscribe(heard);
    drafts.write(KEY, { text: "a" });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(drafts.read(KEY)).toBe(drafts.read(KEY));
    stop();
    drafts.write(KEY, { text: "ab" });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("lands two writes of one key in the order they were made", async () => {
    const { drafts, daemon } = setup();
    daemon.stall();
    drafts.write(KEY, { text: "first" });
    await vi.advanceTimersByTimeAsync(400);
    drafts.write(KEY, { text: "second" });
    await vi.advanceTimersByTimeAsync(400);
    // The second waits for the first to be answered.
    expect(daemon.calls).toEqual([`set ${KEY}`]);
    daemon.release();
    await settled();
    expect(daemon.calls).toEqual([`set ${KEY}`, `set ${KEY}`]);
    expect(daemon.text(KEY)).toBe("second");
  });
});

describe("the journal", () => {
  it("holds a keystroke at once, and lets it go when the daemon has it", async () => {
    const { drafts, journal } = setup();
    drafts.write(KEY, { text: "typed" });
    expect(journal.text(KEY)).toBe("typed");
    await vi.advanceTimersByTimeAsync(400);
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("keeps the draft while the daemon is down, and writes it once it answers", async () => {
    const { drafts, daemon, journal } = setup();
    daemon.setDown(true);
    drafts.write(KEY, { text: "unsaved" });
    await vi.advanceTimersByTimeAsync(400);
    expect(journal.text(KEY)).toBe("unsaved");
    expect(daemon.held.has(KEY)).toBe(false);
    daemon.setDown(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(daemon.text(KEY)).toBe("unsaved");
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("keeps its copy when the draft changed again while a write was on its way", async () => {
    const { drafts, daemon, journal } = setup();
    daemon.stall();
    drafts.write(KEY, { text: "one" });
    await vi.advanceTimersByTimeAsync(400);
    drafts.write(KEY, { text: "one two" });
    daemon.release();
    await settled();
    // The daemon has "one"; the journal still covers "one two".
    expect(daemon.text(KEY)).toBe("one");
    expect(journal.text(KEY)).toBe("one two");
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe("one two");
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("is read before anything else, so a window that died mid-write opens on what was typed", () => {
    const { drafts } = setup({ journal: { [KEY]: stored("never acked", 9, [file("/tmp/a.png")], ["docs/"]) } });
    expect(drafts.read(KEY)).toEqual({ text: "never acked", files: [file("/tmp/a.png")], picked: ["docs/"] });
  });

  it("is written to the daemon at boot when it is newer than what the daemon holds", async () => {
    const { drafts, daemon, journal } = setup({ held: { [KEY]: stored("older", 5) }, journal: { [KEY]: stored("newer", 9) } });
    await drafts.hydrate();
    await settled();
    expect(drafts.read(KEY).text).toBe("newer");
    expect(daemon.text(KEY)).toBe("newer");
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("is written at boot when the daemon holds nothing for it", async () => {
    const { drafts, daemon, journal } = setup({ journal: { [KEY]: stored("only here", 9) } });
    await drafts.hydrate();
    await settled();
    expect(daemon.text(KEY)).toBe("only here");
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("is dropped at boot when the daemon holds something as new", async () => {
    const { drafts, daemon, journal } = setup({ held: { [KEY]: stored("acked", 9) }, journal: { [KEY]: stored("stale", 5) } });
    await drafts.hydrate();
    await settled();
    expect(drafts.read(KEY).text).toBe("acked");
    expect(journal.items.has(KEY)).toBe(false);
    expect(daemon.calls).toEqual([]);
  });

  it("clears at boot a draft that was emptied after the daemon last heard of it", async () => {
    const { drafts, daemon, journal } = setup({ held: { [KEY]: stored("sent already", 5) }, journal: { [KEY]: stored("", 9) } });
    expect(drafts.read(KEY).text).toBe("");
    await drafts.hydrate();
    await settled();
    expect(drafts.read(KEY).text).toBe("");
    expect(daemon.held.has(KEY)).toBe(false);
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("throws away a copy it cannot read", () => {
    const { drafts, journal } = setup({ journal: { [KEY]: "{not json" } });
    expect(drafts.read(KEY).text).toBe("");
    expect(journal.items.has(KEY)).toBe(false);
  });
});

describe("reading the stored drafts at boot", () => {
  it("brings back every draft the daemon holds, and says so", async () => {
    const other = startDraftKey("w1");
    const { drafts } = setup({ held: { [KEY]: stored("in a session", 5, [file("/tmp/a.png")], ["docs/"]), [other]: stored("on the start screen", 6), "tabs:w1": "{}" } });
    const heard = vi.fn();
    drafts.subscribe(heard);
    expect(drafts.read(KEY).text).toBe("");
    await drafts.hydrate();
    expect(drafts.read(KEY)).toEqual({ text: "in a session", files: [file("/tmp/a.png")], picked: ["docs/"] });
    expect(drafts.read(other).text).toBe("on the start screen");
    expect(heard).toHaveBeenCalled();
  });

  it("keeps both when the user typed before the stored draft arrived: the stored one first, and nothing written until then", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("from before", 5, [file("/tmp/a.png")]) } });
    daemon.stall();
    const reading = drafts.hydrate();
    drafts.write(KEY, { text: "typed first" });
    // Neither the pause nor a page about to go writes over what has not been read yet.
    await vi.advanceTimersByTimeAsync(400);
    drafts.flush();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(daemon.calls).toEqual([]);
    expect(daemon.text(KEY)).toBe("from before");
    daemon.release();
    await reading;
    expect(drafts.read(KEY)).toMatchObject({ text: "from before\n\ntyped first", files: [file("/tmp/a.png")] });
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe("from before\n\ntyped first");
  });

  it("writes what was typed while the daemon could not be read, once a later try reads it", async () => {
    const { drafts, daemon, journal } = setup({ held: { [KEY]: stored("from before", 5) } });
    daemon.setDown(true);
    await expect(drafts.hydrate()).rejects.toThrow();
    drafts.write(KEY, { text: "typed meanwhile" });
    drafts.write(sessionDraftKey("s2"), { text: "a new one" });
    daemon.setDown(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(daemon.calls).toEqual([]);
    expect(journal.text(KEY)).toBe("typed meanwhile");
    await drafts.hydrate();
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe("from before\n\ntyped meanwhile");
    expect(daemon.text(sessionDraftKey("s2"))).toBe("a new one");
    expect(journal.items.size).toBe(0);
  });

  it("does not put a journal copy the user went on typing on behind the older stored one", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("hel", 5) }, journal: { [KEY]: stored("hello", 9) } });
    drafts.write(KEY, { text: "hello there" });
    await drafts.hydrate();
    await vi.advanceTimersByTimeAsync(400);
    expect(drafts.read(KEY).text).toBe("hello there");
    expect(daemon.text(KEY)).toBe("hello there");
  });

  it("fills a composer that is on screen and still untouched", async () => {
    const other = sessionDraftKey("s2");
    const { drafts, daemon } = setup({ held: { [KEY]: stored("from before", 5), [other]: stored("another", 5) } });
    daemon.stall();
    const reading = drafts.hydrate();
    drafts.write(other, { text: "typed in the other one" });
    daemon.release();
    await reading;
    expect(drafts.read(KEY).text).toBe("from before");
    expect(drafts.read(other).text).toBe("another\n\ntyped in the other one");
  });

  it("reads a stored value that is not a draft as none", async () => {
    const { drafts } = setup({ held: { [KEY]: "[1,2]", [sessionDraftKey("s2")]: JSON.stringify({ text: 4, files: [], at: 1 }) } });
    await drafts.hydrate();
    expect(drafts.holds(KEY)).toBe(false);
    expect(drafts.holds(sessionDraftKey("s2"))).toBe(false);
  });

  it("rejects when the daemon cannot be read, and reads on a later try", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("from before", 5) } });
    daemon.setDown(true);
    await expect(drafts.hydrate()).rejects.toThrow();
    daemon.setDown(false);
    await drafts.hydrate();
    expect(drafts.read(KEY).text).toBe("from before");
  });
});

describe("sending", () => {
  it("empties the composer and keeps the words stored until the daemon took the message", async () => {
    const { drafts, daemon, journal } = setup();
    drafts.write(KEY, { text: "  ship it  ", files: [file("/tmp/a.png")] });
    const message = drafts.send(KEY);
    expect(drafts.read(KEY)).toEqual({ text: "", files: [], picked: [] });
    expect(drafts.holds(KEY)).toBe(true);
    expect(journal.text(KEY)).toBe("ship it");
    await vi.advanceTimersByTimeAsync(400);
    expect(parseDraft(daemon.held.get(KEY) ?? null)).toMatchObject({ text: "ship it", files: [file("/tmp/a.png")] });

    drafts.sent(KEY, message);
    // Not after a pause: at once.
    await settled();
    expect(daemon.held.has(KEY)).toBe(false);
    expect(journal.items.has(KEY)).toBe(false);
    expect(drafts.holds(KEY)).toBe(false);
  });

  it("stores what was typed since along with the message still on its way", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "first" });
    const message = drafts.send(KEY);
    drafts.write(KEY, { text: "second" });
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe("first\n\nsecond");
    drafts.sent(KEY, message);
    await settled();
    expect(daemon.text(KEY)).toBe("second");
    expect(drafts.read(KEY).text).toBe("second");
  });

  it("gives a message that did not go back to the composer, in front of what was typed since", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "did not go", files: [file("/tmp/a.png")], picked: ["docs/"] });
    const message = drafts.send(KEY);
    drafts.write(KEY, { text: "typed meanwhile", files: [file("/tmp/a.png"), file("/tmp/b.png")] });
    drafts.giveBack(KEY, message);
    expect(drafts.read(KEY)).toEqual({
      text: "did not go\n\ntyped meanwhile",
      files: [file("/tmp/a.png"), file("/tmp/b.png")],
      picked: ["docs/"],
    });
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe("did not go\n\ntyped meanwhile");
  });

  it("gives it back whole into an empty composer, with the files it gathered on the way", () => {
    const { drafts } = setup();
    drafts.write(KEY, { text: "with an upload" });
    const message = drafts.send(KEY);
    drafts.giveBack(KEY, message, [file("/tmp/landed.png")]);
    expect(drafts.read(KEY)).toEqual({ text: "with an upload", files: [file("/tmp/landed.png")], picked: [] });
  });

  it("keeps several messages on their way apart, each settled by its own id", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "one" });
    const one = drafts.send(KEY);
    drafts.write(KEY, { text: "two" });
    const two = drafts.send(KEY);
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(KEY)).toBe("one\n\ntwo");
    drafts.sent(KEY, one);
    await settled();
    expect(daemon.text(KEY)).toBe("two");
    drafts.giveBack(KEY, two);
    expect(drafts.read(KEY).text).toBe("two");
    // Settling one twice, or one never sent, changes nothing.
    drafts.sent(KEY, one);
    drafts.giveBack(KEY, "nobody");
    expect(drafts.read(KEY).text).toBe("two");
  });

  it("gives two messages back in the order they were sent, whichever way they return", async () => {
    const { drafts } = setup();
    const sendTwo = (key: string) => {
      drafts.write(key, { text: "one" });
      const one = drafts.send(key);
      drafts.write(key, { text: "two" });
      return [one, drafts.send(key)] as const;
    };
    const [one, two] = sendTwo(KEY);
    drafts.write(KEY, { text: "typed since" });
    drafts.giveBack(KEY, one);
    drafts.giveBack(KEY, two);
    expect(drafts.read(KEY).text).toBe("one\n\ntwo\n\ntyped since");

    const other = sessionDraftKey("s2");
    const [first, second] = sendTwo(other);
    drafts.giveBack(other, second);
    drafts.giveBack(other, first);
    expect(drafts.read(other).text).toBe("one\n\ntwo");
  });

  it("stores messages on their way in the order a failure would return them", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "one" });
    const one = drafts.send(KEY);
    drafts.write(KEY, { text: "two" });
    const two = drafts.send(KEY);
    drafts.write(KEY, { text: "typed since" });
    drafts.giveBack(KEY, one);
    await vi.advanceTimersByTimeAsync(400);
    // One is back in the composer and two still on its way: a reload now reads as the composer will once two returns.
    expect(daemon.text(KEY)).toBe("one\n\ntwo\n\ntyped since");
    drafts.giveBack(KEY, two);
    expect(drafts.read(KEY).text).toBe("one\n\ntwo\n\ntyped since");
  });

  it("puts a returned message in front when the user rewrote the ones returned before it", () => {
    const edited = putBack({ draft: { text: "one, reworded", files: [], picked: [] }, returned: { text: "one", seq: 1 } }, { text: "two", files: [], picked: [], seq: 2 });
    expect(edited.draft.text).toBe("two\n\none, reworded");
  });

  it("comes back in the composer after a reload that caught a message on its way", async () => {
    const { drafts, daemon } = setup();
    drafts.write(KEY, { text: "lost in flight" });
    drafts.send(KEY);
    await vi.advanceTimersByTimeAsync(400);
    const next = createDrafts({ storage: daemon.storage, journal: fakeJournal().journal });
    await next.hydrate();
    expect(next.read(KEY).text).toBe("lost in flight");
  });

  it("hands what the start screen sent to the session made for it, and clears it once its first turn is taken", async () => {
    const start = startDraftKey("w1");
    const { drafts, daemon } = setup();
    drafts.write(start, { text: "build the login form", files: [file("/tmp/a.png")] });
    const message = drafts.send(start);
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(start)).toBe("build the login form");

    drafts.handOver(start, message, KEY, FIRST);
    await settled();
    // The start screen is clean, and the session's key holds the words while its composer shows none.
    expect(daemon.held.has(start)).toBe(false);
    expect(parseDraft(daemon.held.get(KEY) ?? null)).toMatchObject({ text: "build the login form", files: [file("/tmp/a.png")] });
    expect(drafts.read(KEY).text).toBe("");
    expect(drafts.read(start).text).toBe("");

    drafts.sent(KEY, FIRST);
    await settled();
    expect(daemon.held.has(KEY)).toBe(false);
    expect(daemon.held.size).toBe(0);
  });

  it("puts the words back on the start screen when no session was made", async () => {
    const start = startDraftKey("w1");
    const { drafts, daemon } = setup();
    drafts.write(start, { text: "never started" });
    const message = drafts.send(start);
    drafts.giveBack(start, message);
    expect(drafts.read(start).text).toBe("never started");
    await vi.advanceTimersByTimeAsync(400);
    expect(daemon.text(start)).toBe("never started");
  });

  it("puts a first message the daemon refused in the new session's composer", () => {
    const start = startDraftKey("w1");
    const { drafts } = setup();
    drafts.write(start, { text: "refused" });
    drafts.handOver(start, drafts.send(start), KEY, FIRST);
    drafts.giveBack(KEY, FIRST);
    expect(drafts.read(KEY).text).toBe("refused");
  });

  it("goes over with the paths its files have on the session's machine", () => {
    const start = startDraftKey("w1");
    const { drafts } = setup();
    drafts.write(start, { text: "look", files: [file("/tmp/a.png")] });
    drafts.handOver(start, drafts.send(start), KEY, FIRST, [file("/remote/a.png")]);
    drafts.giveBack(KEY, FIRST);
    expect(drafts.read(KEY).files).toEqual([file("/remote/a.png")]);
  });
});

describe("a deleted session or workspace", () => {
  it("loses its draft here, in the journal and in the daemon", async () => {
    const { drafts, daemon, journal } = setup({ held: { [KEY]: stored("from before", 5) } });
    await drafts.hydrate();
    drafts.forget(KEY);
    await settled();
    expect(drafts.holds(KEY)).toBe(false);
    expect(daemon.held.has(KEY)).toBe(false);
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("never gets the write that was waiting for the typing to pause", async () => {
    const { drafts, daemon, journal } = setup();
    drafts.write(KEY, { text: "typed, then the session was deleted" });
    expect(journal.items.has(KEY)).toBe(true);
    drafts.forget(KEY);
    expect(journal.items.has(KEY)).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    drafts.flush();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(daemon.calls.filter((call) => call.startsWith("set"))).toEqual([]);
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("is deleted behind a write that was already on its way", async () => {
    const { drafts, daemon } = setup();
    daemon.stall();
    drafts.write(KEY, { text: "on the wire" });
    await vi.advanceTimersByTimeAsync(400);
    drafts.forget(KEY);
    daemon.release();
    await settled();
    expect(daemon.calls).toEqual([`set ${KEY}`, `delete ${KEY}`]);
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("takes nothing written after it, from a composer still on screen or a send that ends late", async () => {
    const { drafts, daemon, journal } = setup();
    drafts.write(KEY, { text: "held" });
    const message = drafts.send(KEY);
    drafts.forget(KEY);
    await settled();
    drafts.giveBack(KEY, message);
    drafts.write(KEY, { text: "still typing" });
    drafts.send(KEY);
    drafts.flush();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(daemon.calls.filter((call) => call.startsWith("set"))).toEqual([]);
    expect(daemon.held.has(KEY)).toBe(false);
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("is never set again by a keystroke that follows a write already on its way", async () => {
    const { drafts, daemon } = setup();
    daemon.stall();
    drafts.write(KEY, { text: "on the wire" });
    await vi.advanceTimersByTimeAsync(400);
    drafts.forget(KEY);
    // The composer is still on screen: a keystroke, a late upload.
    drafts.write(KEY, { text: "typed after", files: [file("/tmp/late.png")] });
    daemon.release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(daemon.calls).toEqual([`set ${KEY}`, `delete ${KEY}`]);
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("is deleted, not set, when its delete failed and is tried again after more typing", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("stubborn", 5) }, boot: true });
    await settled();
    daemon.setDown(true);
    drafts.forget(KEY);
    await settled();
    drafts.write(KEY, { text: "typed after" });
    daemon.setDown(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(daemon.calls.filter((call) => call.startsWith("set"))).toEqual([]);
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("is not brought back by the read at boot, nor by a journal copy", async () => {
    const { drafts, daemon, journal } = setup({ held: { [KEY]: stored("held", 5) }, journal: { [KEY]: stored("journaled", 9) } });
    daemon.stall();
    const reading = drafts.hydrate();
    drafts.forget(KEY);
    daemon.release();
    await reading;
    await settled();
    expect(drafts.holds(KEY)).toBe(false);
    expect(daemon.held.has(KEY)).toBe(false);
    expect(journal.items.has(KEY)).toBe(false);
  });

  it("deletes a draft this window never read, one of another run", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("unread", 5) } });
    drafts.forget(KEY);
    await settled();
    expect(daemon.calls).toEqual([`delete ${KEY}`]);
    expect(daemon.held.has(KEY)).toBe(false);
  });

  it("asks again when the daemon did not take the delete", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("stubborn", 5) } });
    daemon.setDown(true);
    drafts.forget(KEY);
    await settled();
    expect(daemon.held.has(KEY)).toBe(true);
    daemon.setDown(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(daemon.held.has(KEY)).toBe(false);
  });
});

describe("files of a draft read back", () => {
  it("drops, quietly and once, the ones that are no longer there", async () => {
    const { drafts, daemon } = setup({ held: { [KEY]: stored("with files", 5, [file("/tmp/kept.png"), file("/tmp/swept.png")]) } });
    await drafts.hydrate();
    const exists = vi.fn(async (path: string) => path !== "/tmp/swept.png");
    await drafts.checkFiles(KEY, exists);
    expect(drafts.read(KEY)).toMatchObject({ text: "with files", files: [file("/tmp/kept.png")] });
    await vi.advanceTimersByTimeAsync(400);
    expect(parseDraft(daemon.held.get(KEY) ?? null)?.files).toEqual([file("/tmp/kept.png")]);
    await drafts.checkFiles(KEY, exists);
    expect(exists).toHaveBeenCalledTimes(2);
  });

  it("keeps a file nobody could answer for", async () => {
    const { drafts } = setup({ journal: { [KEY]: stored("offline", 5, [file("/remote/a.png")]) } });
    await drafts.checkFiles(KEY, async () => {
      throw new Error("That machine is offline");
    });
    expect(drafts.read(KEY).files).toEqual([file("/remote/a.png")]);
  });

  it("looks again for a file nobody could answer for", async () => {
    const { drafts } = setup({ journal: { [KEY]: stored("offline", 5, [file("/remote/a.png"), file("/remote/b.png")]) } });
    await drafts.checkFiles(KEY, async (path) => {
      if (path.endsWith("a.png")) throw new Error("That machine is offline");
      return true;
    });
    const exists = vi.fn(async (path: string) => !path.endsWith("a.png"));
    await drafts.checkFiles(KEY, exists);
    expect(drafts.read(KEY).files).toEqual([file("/remote/b.png")]);
    await drafts.checkFiles(KEY, exists);
    expect(exists).toHaveBeenCalledTimes(2);
  });

  it("does not look for the files of a draft written in this window", async () => {
    const { drafts } = setup();
    drafts.write(KEY, { files: [file("/tmp/just-attached.png")] });
    const exists = vi.fn(async () => false);
    await drafts.checkFiles(KEY, exists);
    expect(exists).not.toHaveBeenCalled();
    expect(drafts.read(KEY).files).toHaveLength(1);
  });
});

describe("inFront", () => {
  it("joins the two texts with a blank line, the returned one first", () => {
    expect(inFront({ text: "back", files: [], picked: [] }, { text: "since", files: [], picked: [] }).text).toBe("back\n\nsince");
  });

  it("is the returned text alone over an empty or blank composer", () => {
    expect(inFront({ text: "back", files: [], picked: [] }, { text: "  ", files: [], picked: [] }).text).toBe("back");
  });

  it("leaves the composer's text alone when the returned message had files and no words", () => {
    const whole = inFront({ text: "", files: [file("/tmp/a.png")], picked: [] }, { text: "since", files: [], picked: [] });
    expect(whole).toEqual({ text: "since", files: [file("/tmp/a.png")], picked: [] });
  });
});
