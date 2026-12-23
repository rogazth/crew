import { describe, expect, it, vi } from "vitest";
import { goneText, hasGone, heldByCrew, isGone } from "./goneFile";

const disk: Record<string, "file" | "folder"> = { "/work/report.pdf": "file", "/work/photos": "folder" };
vi.mock("./api", () => ({
  pathExists: async (path: string) => path in disk,
  pathIsFile: async (path: string) => disk[path] === "file",
}));

const id = "5f0c7e0e-8f5e-4c3e-9a53-0d6a3c2b1f00";
const hash = "0123456789abcdef0123456789abcdef";

describe("a file that is gone", () => {
  it("is not a folder that is there", async () => {
    expect(await hasGone("/work/photos", "local")).toBe(false);
    expect(await hasGone("/work/report.pdf", "local")).toBe(false);
    expect(await hasGone("/work/old.pdf", "local")).toBe(true);
  });

  it("is told from one that could not be read", () => {
    expect(isGone(new Error("No such file or directory (os error 2)"))).toBe(true);
    expect(isGone("No such file or directory (os error 2)")).toBe(true);
    expect(isGone(new Error("Permission denied (os error 13)"))).toBe(false);
    expect(isGone(new Error("Not a directory (os error 20)"))).toBe(false);
    expect(isGone(new Error("Machine is out of reach"))).toBe(false);
  });

  it.each([
    "/Users/ana/Crew/workspaces/shop/.crew/library/report.pdf",
    `/Users/ana/Crew/workspaces/shop/.crew/screenshots/${id}.png`,
    `/data/media/${hash}.png`,
    `/data/media/files/${hash}/Q3.pdf`,
    `/data/tmp/files/${id}.png`,
  ])("expired when Crew held it: %s", (path) => {
    expect(heldByCrew(path)).toBe(true);
    expect(goneText(path).label).toBe("Expired");
  });

  it.each([
    "/Users/ana/Documents/report.pdf",
    "/Users/ana/site/screenshots/home.png",
    `/Users/ana/site/screenshots/${id}.png`,
    "/Users/ana/site/media/logo.png",
    "/Users/ana/library/book.pdf",
  ])("was moved or deleted when it was the person's: %s", (path) => {
    expect(heldByCrew(path)).toBe(false);
    expect(goneText(path, "image").line).toBe("This image was moved or deleted");
  });
});
