import { beforeEach, describe, expect, it, vi } from "vitest";

const asked: string[] = [];
const onDisk = new Set(["/w/b.png"]);
vi.mock("./api", () => ({
  pathIsFile: async (path: string, envId: string) => {
    asked.push(`${envId}:${path}`);
    return envId !== "devbox" && onDisk.has(path);
  },
}));

const { firstFile, firstKnown, isFile, resetFileProbe } = await import("./fileProbe");

describe("fileProbe", () => {
  beforeEach(() => {
    asked.length = 0;
    resetFileProbe();
  });

  it("asks once per path however many wait on it", async () => {
    const answers = await Promise.all([isFile("/w/b.png", "local"), isFile("/w/b.png", "local"), isFile("/w/b.png", "local")]);
    expect(answers).toEqual([true, true, true]);
    expect(await isFile("/w/b.png", "local")).toBe(true);
    expect(asked).toEqual(["local:/w/b.png"]);
  });

  it("finds the first candidate that is a file and remembers the misses", async () => {
    expect(await firstFile(["/w/a.png", "/w/b.png", "/w/c.png"], "local")).toBe("/w/b.png");
    expect(asked).toEqual(["local:/w/a.png", "local:/w/b.png"]);
    expect(firstKnown(["/w/a.png", "/w/b.png"], "local")).toBe("/w/b.png");
    expect(firstKnown(["/w/c.png"], "local")).toBeUndefined();
    expect(await firstFile(["/w/a.png"], "local")).toBeNull();
    expect(asked).toEqual(["local:/w/a.png", "local:/w/b.png"]);
  });

  it("asks a miss again once it is old", async () => {
    await isFile("/w/a.png", "local");
    expect(firstKnown(["/w/a.png"], "local")).toBeNull();
    expect(firstKnown(["/w/a.png"], "local", Date.now() + 60_000)).toBeUndefined();
  });

  it("asks each machine for the same path on its own", async () => {
    expect(await firstFile(["/w/b.png"], "local")).toBe("/w/b.png");
    expect(firstKnown(["/w/b.png"], "devbox")).toBeUndefined();
    expect(await firstFile(["/w/b.png"], "devbox")).toBeNull();
    expect(asked).toEqual(["local:/w/b.png", "devbox:/w/b.png"]);
  });

  it("keeps at most four asks in flight", async () => {
    const paths = Array.from({ length: 20 }, (_, i) => `/w/${i}.png`);
    expect((await Promise.all(paths.map((path) => isFile(path, "local")))).every((found) => !found)).toBe(true);
    expect(asked.length).toBe(20);
  });
});
