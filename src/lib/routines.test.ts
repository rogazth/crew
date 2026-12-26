import { describe, expect, it } from "vitest";
import { runSaid, runsIn, type RoutineRun } from "./routines";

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
    expect(runSaid(run({ report: "**3 emails** need an answer" }), true, undefined, NOW)).toEqual({ text: "3 emails need an answer", when: "Today at 8:00 am", word: null });
    expect(runSaid(run({}), true, undefined, NOW).text).toBe("Nothing new");
    expect(runSaid(run({}), false, undefined, NOW).text).toBe("Done");
  });

  it("is why it failed", () => {
    expect(runSaid(run({ status: "error", error: "Could not open the inbox" }), true, undefined, NOW)).toMatchObject({ text: "Could not open the inbox", word: "Failed" });
    expect(runSaid(run({ status: "error" }), true, undefined, NOW).text).toBe("It did not finish");
  });
});
