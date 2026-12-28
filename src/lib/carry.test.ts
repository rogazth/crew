import { expect, it } from "vitest";
import { cantGoInto, cantLeave, LARGE, MOST_CARRIED, namesOf, type Carried } from "./carry";

const file = (path: string, more: Partial<Carried> = {}): Carried => ({ envId: "box", path, name: path.split("/").at(-1)!, size: 10, folder: false, ...more });

it("says what can't leave another machine", () => {
  expect(cantLeave([file("/a/b.md"), file("/a/c.md", { size: null })], "builder")).toBeNull();
  expect(cantLeave([file("/a/b.md"), file("/a/src", { folder: true })], "builder")).toBe("Folders can’t leave builder");
  expect(cantLeave([file("/a/.env")], "builder")).toBe("Hidden files can’t leave builder");
  expect(cantLeave([file("/a/.git/config")], "builder")).toBeNull();
  expect(cantLeave([file("/a/x.mov", { size: MOST_CARRIED }), file("/a/y.md")], "builder")).toBe(LARGE);
});

it("keeps a folder out of itself, and what is in one out of the same", () => {
  const into = (path: string, envId = "box") => ({ envId, path });
  expect(cantGoInto([file("/a/src", { folder: true })], into("/a/src"))).toBe("itself");
  expect(cantGoInto([file("/a/src", { folder: true })], into("/a/src/deep"))).toBe("itself");
  expect(cantGoInto([file("/a/src", { folder: true })], into("/a/src-old"))).toBeNull();
  expect(cantGoInto([file("/a/b.md")], into("/a"))).toBe("same");
  expect(cantGoInto([file("/a/b.md"), file("/c/d.md")], into("/a"))).toBeNull();
  // The same path on another machine is another place.
  expect(cantGoInto([file("/a/b.md")], into("/a", "local"))).toBeNull();
});

it("names several by how many there are", () => {
  expect(namesOf([file("/a/b.md")])).toBe("b.md");
  expect(namesOf([file("/a/b.md"), file("/a/c.md")])).toBe("2 files");
  expect(namesOf([file("/a/b.md"), file("/a/src", { folder: true })])).toBe("2 things");
});
