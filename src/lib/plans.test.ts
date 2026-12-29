import { expect, it } from "vitest";
import { aboutLong, glanceOf, glanceSaid, leftSaid, paceOf, plansInUse, plansLeft, renewalSaid, usedSaid, type Limit } from "./plans";
import type { PlanUsage } from "./protocol";
import type { ProviderAccount } from "./providerAccounts";

const NOW = 1_000_000_000_000;
const HOUR = 3_600_000;
const read = (provider: string, windows: [used: number, resetsIn: number | null][], more: Partial<PlanUsage> = {}): PlanUsage => ({
  provider,
  windows: windows.map(([usedPercent, resetsIn], at) => ({ id: String(at), label: "", usedPercent, ...(resetsIn !== null && { resetsAt: NOW + resetsIn }) })),
  updatedAt: NOW - HOUR,
  source: "api",
  ...more,
});

it("says the limit that is nearest, and not one that started over", () => {
  expect(plansLeft([read("claude", [[40, HOUR], [70, 9 * HOUR]])], NOW)).toMatchObject([{ left: expect.closeTo(0.3), nearest: { renewsAt: NOW + 9 * HOUR } }]);
  expect(plansLeft([read("claude", [[98, -HOUR], [70, 9 * HOUR]])], NOW)).toMatchObject([{ left: expect.closeTo(0.3) }]);
});

it("takes the last word on an account that two machines read, and names accounts only where there are two", () => {
  const [one] = plansLeft([read("claude", [[10, HOUR]], { account: "a", updatedAt: NOW - 2 * HOUR }), read("claude", [[60, HOUR]], { account: "a" })], NOW);
  expect(one).toMatchObject({ left: expect.closeTo(0.4), account: null });
  expect(plansLeft([read("claude", [[10, HOUR]], { account: "a" }), read("claude", [[60, HOUR]], { account: "b" })], NOW).map(({ account }) => account)).toEqual(["a", "b"]);
});

it("says nothing of one with no limits, nor of one read long ago", () => {
  expect(plansLeft([read("opencode", []), read("codex", [[10, HOUR]], { updatedAt: NOW - 8 * 24 * HOUR })], NOW)).toEqual([]);
});

it("has each limit, and one of a model alone does not say the plan is spent", () => {
  const windows = [["five_hour", 41], ["seven_day_opus", 100]].map(([id, usedPercent]) => ({ id: String(id), label: String(id), usedPercent: Number(usedPercent) }));
  const [plan] = plansLeft([read("claude", [], { windows, plan: "max" })], NOW);
  expect(plan).toMatchObject({ left: expect.closeTo(0.59), plan: "Max", limits: [{ id: "five_hour" }, { id: "seven_day_opus", left: 0 }] });
});

it("keeps the providers in one order, whichever was read first", () => {
  expect(plansLeft([read("grok", [[1, HOUR]]), read("claude", [[1, HOUR]])], NOW).map(({ provider }) => provider)).toEqual(["claude", "grok"]);
});

it("says the limit is reached only when nothing is left", () => {
  expect([1, 0.59, 0.002, 0].map(leftSaid)).toEqual(["100% left", "59% left", "1% left", "Limit reached"]);
  expect([1, 0.59, 0.002, 0].map(usedSaid)).toEqual(["0% used", "41% used", "99% used", "Limit reached"]);
});

const lasting = (id: string, usedPercent: number, windowMinutes?: number) => ({ id, label: id, usedPercent, resetsAt: NOW + HOUR, ...(windowMinutes && { windowMinutes }) });

it("says at a glance the short window of each provider, never a longer one though it is spent, and of one that has none the limit it has", () => {
  const readings = [
    read("grok", [], { windows: [lasting("primary", 100, 10_080)] }),
    read("codex", [], { windows: [lasting("primary", 72, 300), lasting("secondary", 100, 10_080)] }),
    read("claude", [], { windows: [lasting("five_hour", 38, 300), lasting("seven_day", 90, 10_080), lasting("month", 99)] }),
  ];
  expect(glanceOf(plansLeft(readings, NOW)).map(({ provider, limit }) => [provider, limit.id, Math.round(limit.left * 100)])).toEqual([["claude", "five_hour", 62], ["codex", "primary", 28], ["grok", "primary", 0]]);
});

it("is spent until the last of its spent limits starts over", () => {
  const [plan] = plansLeft([read("claude", [[100, HOUR], [100, 50 * HOUR]])], NOW);
  expect(plan?.nearest.renewsAt).toBe(NOW + 50 * HOUR);
});

it("says a window in words, and until when it is out", () => {
  const at = new Date(2026, 11, 28, 18, 10).getTime();
  const said = (left: number, renewsAt: number | null) => glanceSaid({ provider: "claude", limit: { id: "", label: "5 hours", left, renewsAt, lasts: 5 * HOUR } }, at - HOUR);
  const weekly = (renewsIn: number) => glanceSaid({ provider: "grok", limit: { id: "", label: "Weekly", left: 0, renewsAt: at + renewsIn, lasts: 7 * 24 * HOUR } }, at);
  expect([said(0.62, at), said(0, at), said(0, null)]).toEqual(["Claude, 5 hours: 38% used", "Claude, 5 hours: out until 6:10 pm", "Claude, 5 hours: out"]);
  expect([weekly(HOUR), weekly(72 * HOUR)]).toEqual(["Grok, Weekly: out until today at 7:10 pm", "Grok, Weekly: out until Thursday"]);
});

it("says of a provider what is left in the account the workspace runs on, or the default, though another is spent", () => {
  const plans = plansLeft([read("claude", [[38, HOUR]], { account: "a@x.dev" }), read("claude", [[100, HOUR]], { account: "b@x.dev" }), read("codex", [[72, HOUR]])], NOW);
  const account = (who: string, more: Partial<ProviderAccount>) => ({ provider: "claude", who, isDefault: false, workspaces: [], ...more }) as unknown as ProviderAccount;
  const left = (...accounts: ProviderAccount[]) => plansInUse(plans, accounts, "w").map((plan) => Math.round(plan.left * 100));
  expect(left(account("A@x.dev", { isDefault: true }), account("b@x.dev", { workspaces: ["other"] }))).toEqual([62, 28]);
  expect(left(account("a@x.dev", { isDefault: true }), account("b@x.dev", { workspaces: ["w"] }))).toEqual([0, 28]);
  expect(left(account("a@x.dev", {}), account("b@x.dev", { isDefault: true }))).toEqual([0, 28]);
  expect(left()).toEqual([62, 28]);
});

const limit = (left: number, renewsIn: number | null, lasts: number | null = 5 * HOUR): Limit => ({ id: "", label: "", left, renewsAt: renewsIn === null ? null : NOW + renewsIn, lasts });

it("says the pace of a window: what an even one would leave, and when it is spent if that is before it starts over", () => {
  // Two of five hours gone and half spent: the other half goes in two more.
  expect(paceOf(limit(0.5, 3 * HOUR), NOW)).toEqual({ even: expect.closeTo(0.6), runsOutIn: expect.closeTo(2 * HOUR) });
  expect(paceOf(limit(0.8, 3 * HOUR), NOW)).toEqual({ even: expect.closeTo(0.6), runsOutIn: null });
  expect(paceOf(limit(1, 3 * HOUR), NOW)).toEqual({ even: expect.closeTo(0.6), runsOutIn: null });
  expect(paceOf(limit(0.59, 3 * HOUR), NOW)?.runsOutIn).toBeNull();
});

it("says a pace up to the end of a window, and none as it starts, when it is spent or with no dates", () => {
  expect(paceOf(limit(0.01, HOUR / 4), NOW)).toEqual({ even: expect.closeTo(0.05), runsOutIn: expect.closeTo((0.01 * 4.75 * HOUR) / 0.99) });
  expect(paceOf(limit(0.2, 0), NOW)).toBeNull();
  expect(paceOf(limit(0.9, 4.9 * HOUR), NOW)).toBeNull();
  expect(paceOf(limit(0.9, 6 * HOUR), NOW)).toBeNull();
  expect(paceOf(limit(0, 2 * HOUR), NOW)).toBeNull();
  expect(paceOf(limit(0.5, null), NOW)).toBeNull();
  expect(paceOf(limit(0.5, 2 * HOUR, null), NOW)).toBeNull();
});

it("says about how long in one unit", () => {
  expect([10, 40 * 60_000, 59.8 * 60_000, 2.2 * HOUR, 75 * HOUR].map(aboutLong)).toEqual(["1 min", "40 min", "1 h", "2 h", "3 days"]);
});

it("says the hour a short window starts over, though it is tomorrow, and the day of a longer one", () => {
  const night = new Date(2026, 11, 28, 23).getTime();
  const at = (hours: number) => night + hours * HOUR;
  expect(renewalSaid(at(3), 5 * HOUR, night)).toBe("at 2:00 am");
  expect(renewalSaid(at(3), 7 * 24 * HOUR, night)).toBe("tomorrow");
  expect(renewalSaid(at(72), 7 * 24 * HOUR, night)).toBe("Thursday");
  expect(renewalSaid(at(0.5), null, night)).toBe("today at 11:30 pm");
});
