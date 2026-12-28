import { describe, expect, it } from "vitest";
import { byNext, marksOf, runSaid, runsIn, type RoutineRun } from "./routines";

const run = (over: Partial<RoutineRun>): RoutineRun => ({ id: "r", startedAt: new Date(2026, 11, 23, 8).getTime(), finishedAt: null, status: "ok", trigger: "schedule", ...over });
const NOW = new Date(2026, 11, 23, 10, 40).getTime();

describe("the runs a routine carries", () => {
  it("passes over what is not one", () => {
    expect(runsIn(JSON.stringify([run({}), null, { id: 3 }, "x"]))).toHaveLength(1);
    expect(runsIn("{}")).toEqual([]);
    expect(runsIn("no")).toEqual([]);
  });
});

describe("what a run says", () => {
  it("is its report, or that there was none", () => {
    expect(runSaid(run({ report: "**3 emails** need an answer" }), true, undefined, NOW)).toEqual({ text: "3 emails need an answer", when: "Today at 8:00 am", word: null, failed: false });
    expect(runSaid(run({}), true, undefined, NOW).text).toBe("Nothing new");
    expect(runSaid(run({}), false, undefined, NOW).text).toBe("Done");
  });

  it("is why it failed", () => {
    expect(runSaid(run({ status: "error", error: "Could not open the inbox" }), true, undefined, NOW)).toMatchObject({ text: "Could not open the inbox", word: "Failed", failed: true });
    expect(runSaid(run({ status: "error" }), true, undefined, NOW)).toMatchObject({ text: "Failed", word: null, failed: true });
  });
});

describe("the order of a list", () => {
  const next: Record<string, number> = { a: 3, b: 1, c: Infinity, d: 2, e: Infinity };
  it("is when each runs next, and those that do not are last, as they came", () => {
    expect(byNext([], ["a", "c", "b", "e", "d"], (id) => next[id]!)).toEqual(["b", "d", "a", "c", "e"]);
  });

  it("stays as it was for those on screen, and a new one goes among them", () => {
    expect(byNext(["a", "gone", "b"], ["a", "b", "d", "c"], (id) => next[id]!)).toEqual(["d", "a", "b", "c"]);
  });
});

describe("marksOf", () => {
  const of = (...statuses: RoutineRun["status"][]) => marksOf(statuses.map((status, at) => ({ id: String(at), status, startedAt: 0, finishedAt: 0, trigger: "schedule" })));

  it("keeps the last seven that ended, the oldest first", () => {
    const { shown, label } = of("running", "error", "ok", "ok", "ok", "ok", "ok", "ok", "ok");
    expect(shown.map(({ id }) => id)).toEqual(["7", "6", "5", "4", "3", "2", "1"]);
    expect(label).toBe("Last 7 runs: 6 done, 1 failed");
  });

  it("says one, and the skipped ones", () => {
    expect(of("ok").label).toBe("Last run: 1 done");
    expect(of("skipped", "error").label).toBe("Last 2 runs: 1 failed, 1 skipped");
  });

  it("has nothing for one that never ended", () => {
    expect(of("running").shown).toEqual([]);
    expect(of().shown).toEqual([]);
  });
});
