import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DirListing } from "../../../lib/protocol";

type Asked = { path: string; envId: string; done: (listing: Partial<DirListing>) => void; fail: (why: string) => void };
let asked: Asked[] = [];
vi.mock("../../../lib/client", () => ({
  client: {
    request: (_: string, { path }: { path: string }, envId: string) =>
      new Promise((resolve, reject) => asked.push({ path, envId, done: (listing) => resolve({ path, repo: false, entries: [], ...listing }), fail: (why) => reject(new Error(why)) })),
  },
}));
vi.mock("../../../state/machines", () => ({ homeOn: (envId: string) => (envId === "far" ? "/Users/ana" : "/home/ana") }));

const { goTo, openFolders, typeInFolders, useBrowse } = await import("./browse");
const get = useBrowse.getState;
const settle = () => new Promise((done) => setTimeout(done));
const last = () => asked.at(-1)!;

beforeEach(async () => {
  asked = [];
  useBrowse.setState({ envId: "here" });
  void openFolders("other");
  void openFolders("here");
  last().done({});
  await settle();
});

describe("a machine's folders", () => {
  it("opens at the home, by its real path", () => {
    expect(last()).toMatchObject({ path: "/home/ana", envId: "here" });
    expect(get()).toMatchObject({ folder: "/home/ana", ready: true });
  });

  it("is in the real folder after ../ and a pick, also with a crewd that answers what it was asked", async () => {
    typeInFolders("../");
    expect(last().path).toBe("/home");
    last().done({ path: "/home/ana/..", entries: [] });
    await settle();
    expect(get()).toMatchObject({ folder: "/home/ana", listing: { path: "/home" } });
    goTo("/home/ana");
    last().done({});
    await settle();
    expect(get()).toMatchObject({ folder: "/home/ana", listing: { path: "/home/ana" } });
  });

  it("takes the place a link leads to, and does not ask for it twice", async () => {
    goTo("/home/ana/link");
    last().done({ path: "/srv/www" });
    await settle();
    const before = asked.length;
    typeInFolders("sho");
    expect(asked.length).toBe(before);
    expect(get()).toMatchObject({ folder: "/srv/www", find: "sho", ready: true });
  });

  it("hears only the last one asked, in whatever order they answer", async () => {
    typeInFolders("/a/");
    const first = last();
    typeInFolders("/b/");
    last().done({});
    await settle();
    first.done({});
    await settle();
    expect(get().listing?.path).toBe("/b");
    first.fail("late");
    expect(get().failure).toBeNull();
  });

  it("keeps what one machine says away from the other", async () => {
    goTo("/home/ana/slow");
    const slow = last();
    void openFolders("far");
    expect(get()).toMatchObject({ listing: null, ready: false });
    expect(last()).toMatchObject({ path: "/Users/ana", envId: "far" });
    slow.done({});
    await settle();
    expect(get().listing).toBeNull();
  });

  it("goes back to the one on screen without waiting for it", async () => {
    goTo("/home/ana/docs");
    goTo("/home/ana");
    typeInFolders("sho");
    expect(get()).toMatchObject({ ready: true, find: "sho", listing: { path: "/home/ana" } });
  });

  it("can be left while a folder does not answer", async () => {
    vi.useFakeTimers();
    goTo("/home/ana/net");
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    expect(get()).toMatchObject({ slow: true, ready: false });
    goTo("/home/ana");
    last().done({});
    await settle();
    expect(get()).toMatchObject({ slow: false, ready: true, listing: { path: "/home/ana" } });
  });

  it.each([
    ["No such file or directory (os error 2)", "There is no folder at /x"],
    ["Not a directory (os error 20)", "/x is a file, not a folder"],
    ["Too many levels of symbolic links (os error 40)", "There is no folder at /x"],
    ["Permission denied (os error 13)", "You don’t have permission to open /x"],
    ["/x doesn't answer. Its disk may be off", "/x doesn't answer. Its disk may be off"],
  ])("%s", async (why, said) => {
    typeInFolders("/x/");
    last().fail(`/x: ${why}`.replace("/x: /x", "/x"));
    await settle();
    expect(get()).toMatchObject({ failure: said, listing: null, folder: "/home/ana" });
  });
});
