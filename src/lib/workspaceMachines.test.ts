import { describe, expect, it } from "vitest";
import { UPDATE_FIRST, addNote, blockedBy, machineLine, machinesText, removeText, type WorkspaceMachine } from "./workspaceMachines";
import type { WorkspaceRepo } from "./protocol";

const machine = (patch: Partial<WorkspaceMachine> = {}): WorkspaceMachine => ({
  key: "falcon",
  name: "falcon",
  local: false,
  envId: "falcon",
  node: "n",
  here: true,
  placed: true,
  state: "ready",
  repos: [],
  away: null,
  reachable: true,
  ...patch,
});
const OFF = "Off, last seen 2h ago";
const repo = (name: string) => ({ name, state: "no-access" }) as WorkspaceRepo;

describe("how a workspace is on a machine", () => {
  const text = (patch: Partial<WorkspaceMachine>) => machineLine(machine(patch)).text;

  it("says it in a few words", () => {
    expect(text({})).toBe("Ready");
    expect(text({ state: "cloning" })).toBe("Setting up…");
    expect(text({ state: "cloning", placed: false })).toBe("Setting up…");
    expect(text({ state: "missing", repos: [repo("api")] })).toBe("Missing api");
    expect(text({ state: "missing", repos: [repo("api"), repo("web")] })).toBe("Missing 2 repositories");
    expect(text({ state: "update" })).toBe("Update Crew on falcon");
  });

  it("tells one that is off and has it from one that gets it when it is back", () => {
    expect(text({ state: "off", away: OFF })).toBe(OFF);
    expect(text({ state: "off", away: OFF, placed: false })).toBe("Off, last seen 2h ago. It gets it when it’s back.");
  });

  it("knows what the list says of one this window has no link to", () => {
    expect(text({ envId: null, state: null })).toBe("Ready");
  });
});

describe("changing where it is", () => {
  it("never leaves it on no machine", () => {
    const only = machine();
    expect(blockedBy(only, [only, machine({ key: "mini", here: false })], null)).toBe("It has to be on at least one machine.");
    expect(blockedBy(only, [only, machine({ key: "mini" })], null)).toBeNull();
  });

  it("needs someone to tell, and a Crew that knows of it", () => {
    const away = machine({ here: false, reachable: false });
    expect(blockedBy(away, [away], "studio")).toBe("studio is off. Try again when it’s back.");
    expect(blockedBy(machine({ here: false, state: "update" }), [], "studio")).toBe("Update Crew on falcon first.");
  });

  it("says in the menu why one can't be added, or that it waits for it", () => {
    const other = (patch: Partial<WorkspaceMachine>) => addNote(machine({ here: false, placed: false, state: "setup", ...patch }), "studio");
    expect(other({})).toBeNull();
    expect(other({ state: "update" })).toBe(UPDATE_FIRST);
    expect(other({ state: "off", away: OFF })).toBe("Off, last seen 2h ago. It gets it when it’s back.");
    expect(other({ state: "off", away: OFF, reachable: false })).toBe("studio is off. Try again when it’s back.");
  });

  it("names the machines while they fit", () => {
    expect(machinesText(["This Mac"])).toBe("This Mac");
    expect(machinesText(["This Mac", "falcon"])).toBe("This Mac and falcon");
    expect(machinesText(["This Mac", "falcon", "mini"])).toBe("3 machines");
  });

  it("asks with what stays", () => {
    expect(removeText("Shop", "This Mac").title).toBe("Remove “Shop” from this Mac?");
  });
});
