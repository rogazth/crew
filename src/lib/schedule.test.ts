import { describe, expect, it } from "vitest";
import { newPlan, nextOf, planOf, planProblem, planSaid, storedPlan, type Plan } from "./schedule";

/** Local time, as a routine is set. Dec 23, 2026 is a Wednesday. */
const at = (month: number, day: number, hour = 0, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime();
const NOW = at(12, 23, 10, 40);

const cron = (expression: string) => JSON.stringify({ kind: "cron", expression });
const daily = (hour: number, minute: number, ...days: number[]) => JSON.stringify({ kind: "daily", hour, minute, days });
const every = (minutes: number) => JSON.stringify({ kind: "interval", minutes });
const said = (raw: string) => planSaid(planOf(raw, NOW), NOW);
const plan = (over: Partial<Plan>) => ({ ...newPlan(NOW), ...over });

describe("a schedule in plain words", () => {
  it.each([
    [daily(8, 0), "Every day at 8:00 am"],
    [daily(8, 0, 1, 2, 3, 4, 5), "Weekdays at 8:00 am"],
    [daily(23, 5, 0, 6), "Weekends at 11:05 pm"],
    [daily(9, 0, 1), "Mondays at 9:00 am"],
    [daily(9, 0, 0, 1), "Mondays and Sundays at 9:00 am"],
    [daily(9, 0, 1, 3, 5), "Mon, Wed and Fri at 9:00 am"],
    [every(30), "Every 30 minutes"],
    [every(60), "Every hour"],
    [every(180), "Every 3 hours"],
    [JSON.stringify({ kind: "once", at: at(12, 28, 15, 30) }), "Once, Dec 28 at 3:30 pm"],
    [JSON.stringify({ kind: "once", at: at(1, 2, 0, 0, 2027) }), "Once, Jan 2, 2027 at 12:00 am"],
    [cron("0 2 * * 1-5"), "Weekdays at 2:00 am"],
    [cron("30 7 * * mon"), "Mondays at 7:30 am"],
    [cron("0 9 1 * *"), "The 1st of every month at 9:00 am"],
    [cron("0 9 22 * *"), "The 22nd of every month at 9:00 am"],
    [cron("*/15 * * * *"), "Every 15 minutes"],
    [cron("5 */6 * * *"), "Every 6 hours"],
    [cron("0 9,17 * * *"), "Every day at 9:00 am and 5:00 pm"],
    [cron("0 9 1 1 *"), "Cron 0 9 1 1 *"],
    [cron("*/7 * * * *"), "Cron */7 * * * *"],
    ["not a schedule", "No schedule"],
  ])("%s is %s", (raw, words) => expect(said(raw)).toBe(words));
});

describe("what was stored", () => {
  it.each([daily(8, 15), daily(8, 0, 1, 2, 3, 4, 5), daily(9, 0, 2, 4), every(45), every(120), JSON.stringify({ kind: "once", at: at(12, 28, 15, 30) })])("%s comes back as it was", (raw) =>
    expect(storedPlan(planOf(raw, NOW))).toBe(raw),
  );

  it.each(["0 9 13 * *", "*/15 * * * *", "20 */6 * * *", "0 9 1 1 *", "0 9,17 * * mon-fri", "0 0 1 * mon"])("cron %s still runs when it did", (expression) => {
    const { repeat } = planOf(cron(expression), NOW);
    const again = planOf(storedPlan(planOf(cron(expression), NOW)), NOW);
    expect(nextOf(again, NOW)).toBe(nextOf(plan({ repeat: "cron", expression }), NOW));
    expect(again.repeat).toBe(repeat);
  });

  it("keeps a cron that has no plain words", () => {
    expect(planOf(cron("0 9 1 1 *"), NOW)).toMatchObject({ repeat: "cron", expression: "0 9 1 1 *" });
  });
});

/** The cases the daemon answers the same way (crates/crew-core/src/schedule.rs): the two move together. */
describe("the next run", () => {
  it.each([
    ["counts from now, not from the hour", every(30), at(9, 17, 8, 13), at(9, 17, 8, 43)],
    ["is later today", daily(9, 0), at(9, 17, 8), at(9, 17, 9)],
    ["is tomorrow once it has passed", daily(9, 0), at(9, 17, 10), at(9, 18, 9)],
    ["is never this one", daily(9, 0), at(9, 17, 9), at(9, 18, 9)],
    ["passes over the weekend", daily(9, 0, 1, 2, 3, 4, 5), at(9, 18, 15), at(9, 21, 9)],
    ["is a week out", daily(9, 0, 1), at(9, 22, 12), at(9, 28, 9)],
    ["follows a cron", cron("30 6 * * *"), at(9, 17, 8), at(9, 18, 6, 30)],
  ])("%s", (_what, raw, from, next) => expect(nextOf(planOf(raw, from), from)).toBe(next));
});

describe("what cannot be a schedule", () => {
  it.each([
    [{ repeat: "days", days: [] }, "Pick a day"],
    [{ repeat: "hours", hours: 0 }, "Say how many hours"],
    [{ repeat: "once", day: "2026-12-23", hour: 9 }, "That time has passed"],
    [{ repeat: "cron", expression: "0 9 *" }, "Write it as cron: minute, hour, day, month and weekday"],
    [{ repeat: "cron", expression: "0 9 30 2 *" }, "No day is like that"],
    [{ repeat: "once", day: "2026-12-23", hour: 11 }, null],
  ] as [Partial<Plan>, string | null][])("%o", (over, problem) => expect(planProblem(plan(over), NOW)).toBe(problem));
});
