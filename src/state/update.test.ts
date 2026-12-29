import { describe, expect, it } from "vitest";
import type { AppInfo } from "../lib/appInfo";
import type { Process, PtyEntry } from "../lib/protocol";
import type { UpdatePhase } from "../lib/update";
import { atWorkIn, canUpdate, cutBy, failedAt } from "./update";

const now = (phase: UpdatePhase) => ({ ...phase, checkedAt: null });
const build = (release: boolean) => ({ release }) as AppInfo;

describe("what a restart to update cuts", () => {
  it("says nothing with nothing at work", () => {
    expect(cutBy({ chats: 0, services: 0, terminals: 0 })).toBeNull();
  });
  it("tells what goes on by itself from what does not", () => {
    expect(cutBy({ chats: 1, services: 0, terminals: 0 })).toBe("A chat pauses, and carries on by itself.");
    expect(cutBy({ chats: 0, services: 1, terminals: 0 })).toBe("A service stops, and won’t start again by itself.");
    expect(cutBy({ chats: 2, services: 3, terminals: 1 })).toBe("2 chats pause, and carry on by themselves. 3 services and a terminal stop, and won’t start again by themselves.");
  });
  it("counts the runs that are on and the terminals with something in them", () => {
    const processes = [{ runs: [{ state: "running", restarts: 0 }, { state: "exited", exitCode: 0 }] }, { runs: [] }] as unknown as Process[];
    const terminals = [{ busy: true }, { busy: false }] as PtyEntry[];
    expect(atWorkIn(1, processes, terminals)).toEqual({ chats: 1, services: 1, terminals: 1 });
  });
});

it("an update that fails is told by what it was at", () => {
  expect(failedAt("checking")).toBe("check");
  expect(failedAt(undefined)).toBe("check");
  expect(failedAt("downloading")).toBe("download");
  expect(failedAt("staging")).toBe("download");
});

it("a build made here offers no update", () => {
  expect(canUpdate({ now: null, app: null })).toBe(false);
  expect(canUpdate({ now: now({ phase: "idle" }), app: build(false) })).toBe(false);
  expect(canUpdate({ now: now({ phase: "unpackaged" }), app: build(false) })).toBe(false);
  expect(canUpdate({ now: now({ phase: "idle" }), app: build(true) })).toBe(true);
});
