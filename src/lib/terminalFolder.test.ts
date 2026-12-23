import { describe, expect, it, vi } from "vitest";
import { terminalFolder } from "./terminalFolder";
import type { Workspace } from "./types";

const at = (path: string) => vi.fn(async () => ({ path }) as Workspace);
const fails = (why: string) => async () => {
  throw new Error(why);
};

describe("terminalFolder", () => {
  it("starts in the folder there is, asking for nothing", async () => {
    const prepare = at("/ws/shop");
    expect(await terminalFolder({ cwd: "/ws/other", machine: "box", prepare })).toBe("/ws/other");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("has the workspace's folder made where there is none", async () => {
    expect(await terminalFolder({ cwd: "", machine: "box", prepare: at("/ws/shop") })).toBe("/ws/shop");
  });

  it("says why when it can't be made, and never falls back to another folder", async () => {
    await expect(terminalFolder({ cwd: "", machine: "box", prepare: fails("/ws: Permission denied (os error 13)") })).rejects.toThrow(
      "Crew couldn’t get this workspace ready on box. /ws: Permission denied. Open another terminal to try again.",
    );
    await expect(terminalFolder({ cwd: "", machine: "box", prepare: fails("Unknown method: workspace_prepare") })).rejects.toThrow(
      "Update Crew on box to open this workspace there.",
    );
    await expect(terminalFolder({ cwd: "", machine: "box", prepare: at("") })).rejects.toThrow("on box. Open another");
  });
});
