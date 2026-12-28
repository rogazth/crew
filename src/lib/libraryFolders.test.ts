import { expect, test } from "vitest";
import { canHold, followed, foldersIn, goesSoon, holderOf, joined, nameOf, wrongName } from "./libraryFolders";

const of = (path: string, files = 0, lastAt?: number) => ({ path, key: path.toLowerCase().normalize("NFC"), files, ...(lastAt && { lastAt }) });
const paths = (all: readonly { path: string }[]) => all.map(({ path }) => path);

test("the folders of two machines with one name are one, by name and each after the one it is in", () => {
  const all = joined([
    { envId: "a", folders: [of("Quotes", 2, 5), of("Quotes/2026", 1), of("Quotes 2"), of("Quotes 10")] },
    { envId: "b", folders: [of("quotes", 3, 9), of("Art")] },
  ]);
  expect(paths(all)).toEqual(["Art", "Quotes", "Quotes/2026", "Quotes 2", "Quotes 10"]);
  expect(all[1]).toMatchObject({ files: 5, lastAt: 9, on: ["a", "b"] });
  expect(paths(foldersIn(all, ""))).toEqual(["Art", "Quotes", "Quotes 2", "Quotes 10"]);
  expect(paths(foldersIn(all, "QUOTES"))).toEqual(["Quotes/2026"]);
});

test("a path is a name in the one that holds it", () => {
  expect([nameOf("a/b"), holderOf("a/b"), nameOf("a"), holderOf("a")]).toEqual(["b", "a", "a", ""]);
  expect([followed("a/b/c", "a/b", "d"), followed("a/b", "A/B", "d/e"), followed("a/bc", "a/b", "d")]).toEqual(["d/c", "d/e", "a/bc"]);
});

test("a name that is taken is told, whatever its case, but for its own", () => {
  const all = joined([{ envId: "a", folders: [of("Menus"), of("Café")] }]);
  expect(wrongName(all, "", "menus")).toMatch(/taken/);
  expect(wrongName(all, "", "cafe\u0301")).toMatch(/taken/);
  expect(wrongName(all, "", "menus", "Menus")).toBeNull();
  expect(wrongName(all, "Menus", "menus")).toBeNull();
  expect(wrongName(all, "", "a/b")).toMatch(/\//);
});

test("a folder goes neither into itself nor where it is", () => {
  expect([canHold("a", "a"), canHold("a/b", "a"), canHold("", "a"), canHold("b", "a"), canHold("ab", "a"), canHold("", "a/b")]).toEqual([false, false, false, true, true, true]);
});

test("a file says when it goes only once that is near", () => {
  const now = new Date(2026, 11, 27, 9).getTime();
  const at = (days: number, hour: number) => new Date(2026, 11, 27 + days, hour).getTime();
  expect([undefined, at(4, 9), at(3, 8), at(1, 8), at(0, 23), at(-1, 8)].map((when) => goesSoon(when, now))).toEqual([null, null, "Deleted in 3 days", "Deleted tomorrow", "Deleted today", "Deleted today"]);
});
