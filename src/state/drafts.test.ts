import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ held: new Map<string, string>(), off: false, slow: false, asked: 0, gone: null as null | ((ids: Set<string>) => void) }));
vi.mock("../lib/client", () => ({
  client: {
    request: async (method: string, { key, value }: { key: string; value: string }) => {
      if (fake.off) throw new Error("off");
      if (method === "state_get") {
        fake.asked++;
        // The first answer can come after the second.
        if (fake.slow) {
          fake.slow = false;
          await new Promise((done) => setTimeout(done, 50));
        }
        return fake.held.get(key) ?? null;
      }
      if (method === "state_set") fake.held.set(key, value);
      if (method === "state_delete") fake.held.delete(key);
      return null;
    },
  },
}));
vi.mock("./sessions", () => ({ onSessionsGone: (listener: (ids: Set<string>) => void) => (fake.gone = listener) }));

const { attachmentOf, changeDraft, draftOf, hasDraft, isBusy, keptOf, moveDraft, openDraft, parseKept, putBack, refreshDraft, useDrafts } = await import("./drafts");

const page = new EventTarget();
const here = new Map<string, string>();
vi.stubGlobal("window", page);
vi.stubGlobal("localStorage", { getItem: (key: string) => here.get(key) ?? null, setItem: (key: string, value: string) => here.set(key, value), removeItem: (key: string) => here.delete(key) });

let n = 0;
let id = "";
const draft = () => draftOf(useDrafts.getState(), id);
const type = (text: string) => changeDraft(id, () => ({ text }));
const held = () => parseKept(fake.held.get(`draft:session:${id}`))?.text;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(fake, { held: new Map(), off: false, slow: false });
  here.clear();
  id = `s${(n += 1)}`;
});

describe("a draft", () => {
  it("is kept once the typing rests, and goes at once when it is emptied", async () => {
    type("hel");
    type("hello");
    await vi.advanceTimersByTimeAsync(300);
    expect(held()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(held()).toBe("hello");
    type("");
    await vi.advanceTimersByTimeAsync(1);
    expect(held()).toBeUndefined();
  });

  it.each(["pagehide", "visibilitychange"])("is kept in the window on %s when crewd does not have it, and the newest of the two comes back", async (event) => {
    fake.held.set(`draft:session:${id}`, JSON.stringify({ text: "old", files: [], at: 1 }));
    openDraft("starts listening");
    type("not kept yet");
    page.dispatchEvent(new Event(event));
    useDrafts.setState({}, true);
    openDraft(id);
    await vi.advanceTimersByTimeAsync(1);
    expect(draft().text).toBe("not kept yet");
    expect(here.has(`crew-draft:${id}`)).toBe(false);
  });

  it("says whether something is still on its way", () => {
    expect(isBusy()).toBe(false);
    changeDraft(id, () => ({ files: [{ ...attachmentOf({ name: "a.png", path: "", size: 3, kind: "image" }), path: null, sent: 1 }] }));
    expect(isBusy()).toBe(true);
    changeDraft(id, ({ files }) => ({ files: files.map((file) => ({ ...file, path: "/a.png" })) }));
    expect(isBusy()).toBe(false);
  });

  it("is read once, however many ask for it while it comes", async () => {
    fake.held.set(`draft:session:${id}`, JSON.stringify({ text: "old", files: [], at: 1 }));
    here.set(`crew-draft:${id}`, JSON.stringify({ text: "old and more", files: [], at: 2 }));
    fake.slow = true;
    fake.asked = 0;
    void openDraft(id);
    void openDraft(id);
    await vi.advanceTimersByTimeAsync(100);
    expect(draft().text).toBe("old and more");
    expect(fake.asked).toBe(1);
    // Kept, by then.
    await vi.advanceTimersByTimeAsync(500);
    void openDraft(id);
    void openDraft(id);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.asked).toBe(2);
  });

  it("goes ahead of what was typed before it came", async () => {
    fake.held.set(`draft:session:${id}`, JSON.stringify({ text: "from before", files: [{ name: "a.md", path: "/a.md" }], at: 1 }));
    openDraft(id);
    type("typed");
    await vi.advanceTimersByTimeAsync(1);
    expect(draft().text).toBe("from before\n\ntyped");
    expect(draft().files.map((file) => file.path)).toEqual(["/a.md"]);
  });

  it("holds the messages nobody said they have, as they were sent, and apart from what is in the field", async () => {
    const message = { files: [], named: [], problem: null, after: "b1", at: 3 };
    const out = [{ ...message, nonce: "1", text: "gone", taken: true }, { ...message, nonce: "2", text: "lost", taken: false }];
    const kept = keptOf({ text: "next", files: [], named: [], out }, 5);
    expect(kept).toEqual({ text: "next", files: [], named: [], at: 5, out: [{ nonce: "2", text: "lost", files: [], named: [], after: "b1", at: 3 }] });
    fake.held.set(`draft:session:${id}`, JSON.stringify(kept));
    const back = openDraft(id);
    await vi.advanceTimersByTimeAsync(1);
    expect(await back).toMatchObject([{ nonce: "2", text: "lost", at: 3, taken: false }]);
    expect(draft()).toMatchObject({ text: "next", out: [{ nonce: "2" }] });
  });

  it("says that a file did not get there, when the window went first", async () => {
    changeDraft(id, () => ({ files: [{ ...attachmentOf({ name: "big.zip", path: "" }), path: null, size: 9 }] }));
    page.dispatchEvent(new Event("pagehide"));
    useDrafts.setState({}, true);
    void openDraft(id);
    await vi.advanceTimersByTimeAsync(1);
    expect(draft().files).toMatchObject([{ name: "big.zip", path: null, size: 9, problem: expect.stringContaining("Attach it again") }]);
  });

  it("keeps who was named, and where", async () => {
    const lead = { id: "b", name: "Lead", at: 4 };
    changeDraft(id, () => ({ text: "ask @Lead", named: [lead] }));
    type("please ask @Lead");
    expect(draft().named).toEqual([{ ...lead, at: 11 }]);
    putBack(id, { text: "first", files: [], named: [] });
    expect(draft()).toMatchObject({ text: "first\n\nplease ask @Lead", named: [{ ...lead, at: 18 }] });
    await vi.advanceTimersByTimeAsync(400);
    expect(parseKept(fake.held.get(`draft:session:${id}`))?.named).toEqual(draft().named);
  });

  it("takes back a file once", () => {
    const file = attachmentOf({ name: "a.md", path: "/a.md" });
    changeDraft(id, () => ({ files: [file] }));
    putBack(id, { text: "", named: [], files: [attachmentOf({ name: "a.md", path: "/a.md" })] });
    expect(draft().files).toHaveLength(1);
  });

  it("goes with its session", async () => {
    type("words");
    fake.gone!(new Set([id]));
    await vi.advanceTimersByTimeAsync(1000);
    expect(useDrafts.getState()[id]).toBeUndefined();
    expect(held()).toBeUndefined();
  });
});

describe("another window", () => {
  const theirs = (text: string) => fake.held.set(`draft:session:${id}`, JSON.stringify({ text, files: [], at: Date.now() + 1 }));
  const opened = async () => {
    void openDraft(id);
    await vi.advanceTimersByTimeAsync(1);
  };

  it("sent it or emptied it: it goes from here too", async () => {
    theirs("a long thought");
    await opened();
    await vi.advanceTimersByTimeAsync(500);
    fake.held.clear();
    await refreshDraft(id);
    expect(draft().text).toBe("");
  });

  it("went on with it: that is what is here", async () => {
    await opened();
    theirs("one");
    await refreshDraft(id);
    expect(draft().text).toBe("one");
    // Nothing here changed, so nothing is written.
    await vi.advanceTimersByTimeAsync(1000);
    expect(held()).toBe("one");
  });

  it("does not take away what is being written here", async () => {
    await opened();
    theirs("one");
    const look = refreshDraft(id);
    type("two");
    await look;
    expect(draft().text).toBe("one\n\ntwo");
    type("mine");
    theirs("other");
    await refreshDraft(id);
    expect(draft().text).toBe("mine");
  });
});

it("goes whole to the chat made in the place of its own, and nothing is kept under the first again", async () => {
  await openDraft(id);
  type("half a thought");
  const to = `${id} again`;
  moveDraft(id, to);
  expect(draftOf(useDrafts.getState(), to).text).toBe("half a thought");
  type("late");
  await vi.advanceTimersByTimeAsync(1000);
  expect([...fake.held.keys()]).toEqual([`draft:session:${to}`]);
  expect(await openDraft(to)).toEqual([]);
  expect(draftOf(useDrafts.getState(), to).text).toBe("half a thought");
});

it("is known to be nothing only once crewd holds nothing, and not while it can't be asked", async () => {
  await openDraft(id);
  type("words");
  expect(await hasDraft(id)).toBe(true);
  expect(held()).toBe("words");
  type("  ");
  expect(await hasDraft(id)).toBe(false);
  expect(held()).toBeUndefined();
  fake.off = true;
  expect(await hasDraft("never read")).toBe(true);
});

it("reads nothing from what is not a draft", () => {
  for (const raw of [null, "", "{", "[]", '{"text":1}']) expect(parseKept(raw)).toBeNull();
});
