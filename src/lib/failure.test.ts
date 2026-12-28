import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failureText } from "./failure";

describe("failureText", () => {
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it.each([
    ["/w/a.png: No space left on device (os error 28)", /enough space/],
    ["Permission denied (os error 13)", /permission/],
    ["No such file or directory (os error 2)", /isn’t there/],
    ["Connection refused (os error 61)", /Couldn’t connect/],
    ["Unknown method workspace_move", /can’t do that/],
    ["database is locked", /inside the app/],
    ['invalid type: string "x", expected u32', /inside the app/],
    ["missing field `id`", /inside the app/],
    ["", /inside the app/],
  ])("says %j in plain words", (raw, said) => {
    expect(failureText(new Error(raw))).toMatch(said);
  });

  it("hides a fault of the code", () => {
    expect(failureText(new TypeError("x is undefined"))).toMatch(/inside the app/);
  });

  it("keeps what was written for the person", () => {
    const written = "This machine is off. Try again once it is on.";
    expect(failureText(new Error(written))).toBe(written);
    expect(failureText("me@box: Permission denied (publickey).")).toBe("Me@box: Permission denied (publickey).");
  });

  it("drops what wraps the reason", () => {
    expect(failureText(new Error("Error invoking remote method 'x:y': Error: Pick a folder"))).toBe("Pick a folder");
    expect(failureText("fatal: a branch named 'b' already exists")).toBe("A branch named 'b' already exists");
    expect(failureText("Too many levels of symbolic links (os error 62)")).toBe("Too many levels of symbolic links");
  });
});
