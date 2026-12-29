import { describe, expect, it } from "vitest";
import type { Block, ToolDetail, ToolStatus } from "./protocol";
import { madeOf, spansOf, stepNow, toldOf } from "./work";

let count = 0;
const call = (detail?: ToolDetail, status: ToolStatus = "completed", at?: number, durationMs?: number): Block => {
  const id = String((count += 1));
  return { id, role: "tool", text: "Tool", ...(at !== undefined && { at }), tool: { callId: id, name: "Tool", title: "Tool", status, ...(detail && { detail }), ...(durationMs !== undefined && { durationMs }) } };
};
const ran = (command: string, status?: ToolStatus, at?: number, durationMs?: number) => call({ kind: "command", command }, status, at, durationMs);
const thought = (text: string, at?: number): Block => ({ id: String((count += 1)), role: "reasoning", text, ...(at !== undefined && { at }) });

describe("the step that is told", () => {
  it("is the call that runs, not one written after it that waits", () => {
    const [done, runs, waits] = [ran("a"), ran("npm test", "pending"), ran("b", "pending")];
    expect(stepNow([done, runs, waits], true)).toBe(runs);
    expect(stepNow([done], true)).toBe(done);
  });

  it("is the last thing it did when it is over, and a thought when there was nothing more", () => {
    const [first, last, so] = [ran("a"), ran("b"), thought("So")];
    expect(stepNow([first, last, so], false)).toBe(last);
    expect(stepNow([so, thought(" ")], false)).toBe(so);
  });
});

describe("how a step is told", () => {
  it("is what it was and what there was to it, the same wherever it is", () => {
    expect(toldOf(ran("cd /home/me/app; git status"), false)).toEqual({ mark: { of: "command" }, title: "Ran a command", detail: "git status", state: "done" });
    expect(toldOf(call({ kind: "file", path: "/home/me/app/src/a.ts" }, "pending"), true, "/home/me/app")).toEqual({ mark: { of: "file", name: "a.ts" }, title: "Reading a.ts", detail: "src", state: "now" });
  });

  it("goes on being done while nothing comes after it", () => {
    expect(toldOf(ran("npm test"), true)).toMatchObject({ title: "Running the tests", state: "now" });
  });

  it("says how it ended when it was not well", () => {
    expect(toldOf(ran("npm test", "failed"), false)).toMatchObject({ title: "Ran the tests", state: "failed" });
    expect(toldOf(ran("npm test", "interrupted"), false)).toMatchObject({ title: "Running the tests", state: "stopped" });
  });

  it("does not follow a thought as it grows", () => {
    expect(toldOf(thought("The heron waits"), true).detail).toBe("");
    expect(toldOf(thought("The heron waits"), false).detail).toBe("The heron waits");
  });
});

describe("how long each was", () => {
  it("is what was timed, or until the next one began", () => {
    const steps = [ran("a", "completed", 1000, 300), ran("b", "completed", 2000), thought("So", 5000), ran("c", "completed", 9000)];
    const spans = spansOf(steps, false, 10_000, new Map([[steps[2]!.id, 1500]]));
    expect(spans.map(({ ms, from }) => [ms, from])).toEqual([[300, 0], [3000, 300], [1500, 3300], [2000, 4800]]);
  });

  it("is not known of the one it is on, nor of the last when nobody knows when it was over", () => {
    expect(spansOf([ran("a", "completed", 0), ran("b", "pending", 500)], true, null, new Map()).map(({ ms }) => ms)).toEqual([500, null]);
    expect(spansOf([ran("a")], false, null, new Map())[0]!.ms).toBeNull();
  });

  it("leaves out a thought with no words, unless it is what it is on", () => {
    const steps = [ran("a", "completed", 0), thought("", 100)];
    expect(spansOf(steps, false, 200, new Map())).toHaveLength(1);
    expect(spansOf(steps, true, null, new Map())).toHaveLength(2);
  });
});

it("is made again only when a block is another, and is the same while it says the same", () => {
  let made = 0;
  const [a, b] = [ran("a"), ran("b")];
  const took = new Map<string, number>();
  const pick = madeOf([a.id, b.id], (blocks) => ((made += 1), { count: blocks.length }));
  const first = pick({ took, blocks: new Map([[a.id, a], [b.id, b]]) });
  expect(pick({ took, blocks: new Map([[a.id, a], [b.id, b], ["z", a]]) })).toBe(first);
  expect(made).toBe(1);
  expect(pick({ took, blocks: new Map([[a.id, { ...a }], [b.id, b]]) })).toBe(first);
  expect(made).toBe(2);
});
