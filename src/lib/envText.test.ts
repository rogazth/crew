import { describe, expect, it } from "vitest";
import type { EnvLink } from "./client/registry";
import { bareHost, isOff, lastSeenText, machineState, offText, whereOf } from "./envText";

const link = (patch: Partial<EnvLink>) => ({ ssh: null, host: null, user: null, ...patch }) as EnvLink;

describe("a machine that is off", () => {
  const now = 1_800_000_000_000;
  const off = (ago: number | null, patch: Partial<EnvLink> = {}) =>
    link({ status: "offline", mismatch: false, lastSeen: ago === null ? null : now - ago, ...patch });
  const HOUR = 3_600_000;

  it("says for how long, in one unit, and nothing when it was just now or never", () => {
    expect(offText(off(2.5 * HOUR), now)).toBe("Off 2h");
    expect(offText(off(HOUR * 74), now)).toBe("Off 3d");
    expect(offText(off(5_000), now)).toBe("Off");
    expect(offText(off(null), now)).toBe("Off");
  });

  it("is not off while it answers or is being reached", () => {
    expect(offText(off(HOUR, { status: "online" }), now)).toBeNull();
    expect(isOff(off(HOUR, { status: "connecting" }))).toBe(false);
    expect(offText(null, now)).toBeNull();
  });

  it("asks for the update when that is what stops it", () => {
    const old = off(HOUR, { status: "online", mismatch: true });
    expect([offText(old, now), machineState(old, now)]).toEqual(["Can’t connect", "Can’t connect"]);
  });

  it("reads as a state in the list of machines", () => {
    expect(machineState(off(2 * HOUR), now)).toBe("Off, last seen 2h ago");
    expect(machineState(off(null), now)).toBe("Off");
    expect(machineState(off(0, { status: "online" }), now)).toBe("On");
    expect(lastSeenText(off(1_000), now)).toBe("last seen just now");
  });
});

describe("whereOf", () => {
  it("joins the user and an alias or host", () => {
    expect(whereOf(link({ ssh: "box", user: "me" }))).toBe("me@box");
    expect(whereOf(link({ host: "10.0.0.2", user: "me" }))).toBe("me@10.0.0.2");
    expect(whereOf(link({ host: "10.0.0.2" }))).toBe("10.0.0.2");
    expect(whereOf(link({}))).toBe("");
  });

  it("keeps an ssh:// target valid with the user inside it", () => {
    expect(whereOf(link({ ssh: "ssh://box:2222", user: "me" }))).toBe("ssh://me@box:2222");
    expect(whereOf(link({ ssh: "ssh://me@box:2222", user: "me" }))).toBe("ssh://me@box:2222");
    expect(whereOf(link({ ssh: "ssh://box:2222" }))).toBe("ssh://box:2222");
  });
});

describe("bareHost", () => {
  it("drops the scheme, user and port", () => {
    expect(bareHost("ssh://me@box:2222")).toBe("box");
    expect(bareHost("ssh://box:2222")).toBe("box");
    expect(bareHost("box")).toBe("box");
  });
});
