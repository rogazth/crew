import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserHold } from "../../src/lib/browser/bridge";
import { STOPPED } from "./agent-tools";
import { acts, createHolds, IN_CONTROL, IN_USE_MS, QUIET_MS } from "./holds";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const ada = { sessionId: "s1", name: "Ada", parents: [] };
const bo = { sessionId: "s2", name: "Bo", parents: ["s9"] };
const lease = (sessionId: string, tab = "browser:a") => ({ tab, holder: "?", sessionId });
const TAB = "browser:a";

function setup() {
  let list: BrowserHold[] = [];
  const ended: string[] = [];
  const used = new Map<string, number>();
  const holds = createHolds({ onChange: (next) => (list = next), end: (tab, why) => ended.push(`${tab}: ${why}`), usedAt: (tab) => used.get(tab) ?? 0 });
  const now = () => list.map(({ tab, holder, acting, control }) => `${tab} ${holder}${acting ? " acts" : " reads"}${control ? ", taken" : ""}`);
  return { holds, ended, used, now };
}

it("counts whatever it does not know as acting", () => {
  expect(["browser_snapshot", "browser_screenshot", "browser_wait_for", "browser_console", "browser_network"].map(acts)).toEqual([false, false, false, false, false]);
  expect(["browser_click", "browser_navigate", "open_tab", "browser_evaluate", "browser_attach", "a_tool_nobody_knows"].every(acts)).toBe(true);
});

describe("a tab an agent uses", () => {
  it("is in use from its first call, with a lease or with none, and one that acted has it to itself", () => {
    const { holds, now } = setup();
    holds.set("local", [lease("s1")]);
    expect(now()).toEqual([]);
    holds.begin("local", ada, TAB, false);
    expect(now()).toEqual(["browser:a Ada reads"]);
    holds.begin("local", ada, TAB, true);
    holds.begin("local", ada, TAB, false);
    expect(now()).toEqual(["browser:a Ada acts"]);
    holds.begin("devbox", bo, "browser:b", false);
    expect(now()).toEqual(["browser:a Ada acts", "browser:b Bo reads"]);
  });

  it("goes with its lease, and what ran there ends", () => {
    const { holds, now, ended } = setup();
    holds.set("local", [lease("s1")]);
    holds.begin("local", ada, TAB, true);
    holds.set("local", [lease("s2")]);
    expect(now()).toEqual([]);
    expect(ended).toEqual([`${TAB}: ${STOPPED}`]);
  });

  it("goes after a while of a machine that says nothing of leases, and at once with its link", () => {
    const { holds, now } = setup();
    holds.begin("devbox", bo, TAB, true);
    holds.set("devbox", []);
    vi.advanceTimersByTime(QUIET_MS - 1000);
    holds.ended(TAB);
    vi.advanceTimersByTime(QUIET_MS - 1000);
    expect(now()).toEqual(["browser:a Bo acts"]);
    vi.advanceTimersByTime(2000);
    expect(now()).toEqual([]);
    holds.begin("devbox", bo, TAB, true);
    holds.lost("devbox");
    expect(now()).toEqual([]);
  });

  it("is the first one's until it lets go, on whichever machine the other is", () => {
    const { holds } = setup();
    holds.set("local", [lease("s1")]);
    holds.begin("local", ada, TAB, false);
    expect(holds.refuses("devbox", bo, TAB)).toMatch(/in use by Ada, on another machine/);
    expect(holds.refuses("devbox", ada, TAB)).toMatch(/in use by Ada/);
    expect(holds.refuses("local", ada, TAB)).toBeNull();
    holds.set("local", []);
    expect(holds.refuses("devbox", bo, TAB)).toBeNull();
  });
});

describe("the person's word on it", () => {
  it("takes it at once, and the agent neither uses nor reads it until they hand it back, whatever its machine says", () => {
    const { holds, now, ended } = setup();
    holds.set("devbox", [lease("s1")]);
    holds.begin("devbox", ada, TAB, true);
    expect(holds.take(TAB)?.machine).toBe("devbox");
    expect(now()).toEqual(["browser:a Ada acts, taken"]);
    expect(ended).toEqual([`${TAB}: ${IN_CONTROL}`]);
    vi.advanceTimersByTime(60 * 60_000);
    holds.set("devbox", [lease("s1")]);
    expect(holds.refuses("devbox", ada, TAB)).toBe(IN_CONTROL);
    expect(holds.isTaken(TAB)).toBe(true);
    holds.back(TAB);
    expect(holds.isTaken(TAB)).toBe(false);
    expect(holds.refuses("devbox", ada, TAB)).toBeNull();
    expect(holds.needsYes("devbox", ada, TAB, true)).toBe(false);
  });

  it("stands when the agent lets go and comes again: to act there, or read it, it needs a yes for that tab", () => {
    const { holds } = setup();
    holds.set("local", [lease("s1")]);
    holds.begin("local", ada, TAB, true);
    holds.take(TAB);
    vi.advanceTimersByTime(10);
    holds.set("local", []);
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(holds.refuses("local", ada, TAB)).toBeNull();
    expect(holds.isTaken(TAB)).toBe(true);
    expect([holds.needsYes("local", ada, TAB, true), holds.needsYes("local", bo, TAB, true)]).toEqual([true, true]);
    expect(holds.needsYes("local", ada, TAB, false)).toBe(true);
    holds.letAct("local", "s1", TAB);
    expect(holds.needsYes("local", ada, TAB, true)).toBe(false);
  });

  it("stops a session and those with it, on every tab of theirs, and those are taken back too", () => {
    const { holds, now } = setup();
    holds.begin("local", ada, TAB, true);
    holds.begin("local", bo, "browser:b", false);
    holds.begin("devbox", ada, "browser:c", true);
    expect(holds.stop("local", new Set(["s9"]))).toEqual(["browser:b"]);
    expect(holds.stop("local", new Set(["s1"]))).toEqual([TAB]);
    expect(now()).toEqual(["browser:c Ada acts"]);
    expect(holds.needsYes("local", ada, TAB, true)).toBe(true);
    holds.forget(TAB);
    expect(holds.needsYes("local", ada, TAB, true)).toBe(false);
  });

  it("keeps an agent from acting in a page they are in, and not from one they were in a while ago", () => {
    const { holds, used } = setup();
    vi.advanceTimersByTime(1000);
    used.set(TAB, Date.now());
    vi.advanceTimersByTime(IN_USE_MS - 1);
    expect(holds.needsYes("local", ada, TAB, true)).toBe(true);
    expect(holds.needsYes("local", ada, TAB, false)).toBe(false);
    holds.letAct("local", "s1", TAB);
    expect([holds.needsYes("local", ada, TAB, true), holds.needsYes("local", bo, TAB, true)]).toEqual([false, true]);
    vi.advanceTimersByTime(1);
    expect(holds.needsYes("local", bo, TAB, true)).toBe(false);
    // Each time they use it again is another.
    used.set(TAB, Date.now());
    expect(holds.needsYes("local", ada, TAB, true)).toBe(true);
  });
});
