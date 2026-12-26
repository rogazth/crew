import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileSearchResult, SearchHit } from "../lib/protocol";

type Call = { method: string; query: string; asker: string; answer: (result: unknown) => void };
const calls: Call[] = [];
vi.mock("../lib/client", () => ({
  client: { request: (method: string, { query, asker }: { query: string; asker: string }) => new Promise((answer) => calls.push({ method, query, asker, answer })) },
}));
const { findMessages } = await import("./messageFinds");
const { findInFiles, readNames, useNames } = await import("./fileFinds");

const settle = () => new Promise((done) => setTimeout(done));
const ask = (query: string, envId = "local") => findMessages("search", envId, { query, sessionIds: [] });
const asked = () => calls.map(({ query }) => query);
const root = { envId: "local", path: "/w" };
const found = (cancelled = false): FileSearchResult => ({ files: [], matches: 0, truncated: false, cancelled });

beforeEach(() => void (calls.length = 0));

describe("what was said", () => {
  it("is asked of a machine once at a time, and then only the last words", async () => {
    const answers = ["a", "ab", "abc"].map((query) => ask(query));
    void ask("abc", "devbox");
    expect(asked()).toEqual(["a", "abc"]);
    calls[0]!.answer([] satisfies SearchHit[]);
    await settle();
    expect(asked()).toEqual(["a", "abc", "abc"]);
    calls[2]!.answer([]);
    expect(await Promise.all(answers)).toEqual([[], null, []]);
  });
});

describe("what files say", () => {
  it("is asked at once in place of what the same one asked before", async () => {
    const first = findInFiles(root, "a");
    const second = findInFiles(root, "ab");
    expect(asked()).toEqual(["a", "ab"]);
    calls[0]!.answer(found(true));
    calls[1]!.answer(found());
    expect(await first).toBeNull();
    expect((await second)?.query).toBe("ab");
  });

  it("waits for another one who looks in the same folder, and asks again when another window took its place", async () => {
    const files = findInFiles(root, "tab");
    const page = findInFiles(root, "page", undefined, "search");
    expect(asked()).toEqual(["tab"]);
    calls[0]!.answer(found());
    await files;
    await settle();
    expect(asked()).toEqual(["tab", "page"]);
    calls[1]!.answer(found(true));
    await vi.waitFor(() => expect(asked()).toEqual(["tab", "page", "page"]));
    calls[2]!.answer(found());
    expect((await page)?.result).toEqual(found());
  });
});

describe("who asks for files", () => {
  it("is named by field and by window, so crewd gives up only that one's", async () => {
    const asked = ["search w1", "search w2"].map((asker) => findInFiles({ envId: "local", path: `/${asker}` }, "a", undefined, asker));
    calls.forEach(({ answer }) => answer(found()));
    await Promise.all(asked);
    const [one, two] = calls.map((call) => call.asker);
    expect(one).toMatch(/^\w+ search w1$/);
    expect(two).toBe(one!.replace("w1", "w2"));
  });

  it("waits longer each time another window takes its place", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const asked = findInFiles(root, "a");
    for (const [time, wait] of [150, 300, 450].entries()) {
      calls[time]!.answer(found(true));
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(calls).toHaveLength(time + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(time + 2);
    }
    calls[3]!.answer(found());
    expect((await asked)?.problem).toBeNull();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
});

describe("the names of files", () => {
  it("are held for the last three folders", async () => {
    for (const path of ["/a", "/b", "/c", "/a", "/d"]) {
      const read = readNames({ envId: "local", path });
      calls.at(-1)!.answer([{ path: `${path}/x`, relative: "x", name: "x" }]);
      await read;
    }
    expect(Object.keys(useNames.getState()).map((key) => key.slice(-2)).toSorted()).toEqual(["/a", "/c", "/d"]);
  });
});
