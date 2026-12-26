import { describe, expect, it, vi } from "vitest";
import { fileTab, kept, passed, type Strip, type Tab } from "./tabs";

// Only the strips are under test: the stores they hear from talk to crewd.
vi.mock("./frame", () => ({}));
vi.mock("./sessions", () => ({}));
vi.mock("./workspaces", () => ({}));
vi.mock("../lib/client", () => ({}));
vi.mock("../lib/client/registry", () => ({}));

const file = (name: string, passing = true) => fileTab({ envId: "local", path: `/w/${name}` }, passing);
const FILES: Tab = { key: "files", kind: "files" };
const NEW: Tab = { key: "new", kind: "new" };
const said = ({ tabs, active }: Strip) =>
  tabs.map((tab) => `${tab.key === active ? ">" : ""}${tab.kind === "file" ? `${tab.path.slice(3)}${tab.passing ? "~" : ""}` : tab.key}`).join(" ");

describe("a file that is only looked at", () => {
  const start: Strip = { tabs: [FILES, file("kept", false)], active: "files" };
  it("gives its place to the next, and closing that goes back to where it was opened from", () => {
    const one = passed(start, file("one"));
    expect(said(one)).toBe("files >one~ kept");
    const two = passed({ ...one, active: "files", trail: [] }, file("two"));
    expect(said(two)).toBe("files >two~ kept");
    expect(two.trail).toEqual(["files"]);
    expect(passed(two, file("three")).trail).toEqual(["files"]);
  });
  it("stays once it is kept", () => {
    const one = kept(passed(start, file("one")), file("one").key);
    expect(said(passed(one, file("two")))).toBe("files one >two~ kept");
    expect(kept(one, file("one").key)).toBe(one);
  });
  it("goes to one that is open, and takes the place of a new tab", () => {
    expect(said(passed(passed(start, file("one")), file("kept")))).toBe("files one~ >kept");
    expect(said(passed({ tabs: [NEW], active: "new" }, file("one")))).toBe(">one~");
    expect(said(passed({ tabs: [file("one"), NEW], active: "new" }, file("two")))).toBe(">two~");
  });
});
