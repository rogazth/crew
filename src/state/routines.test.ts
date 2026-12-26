import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Routine } from "../lib/protocol";
import { newPlan, storedPlan, type Plan } from "../lib/schedule";

const fake = vi.hoisted(() => ({
  on: new Map<string, (payload: unknown, env: string) => void>(),
  connected: [] as ((env: string) => void)[],
  off: false,
  /** What crewd has, and what it was asked to keep. */
  rows: [] as unknown[],
  kept: [] as unknown[],
  answers: (row: Record<string, unknown>) => row,
}));
vi.mock("../lib/client", () => ({
  client: {
    on: (event: string, listener: (payload: unknown, env: string) => void) => fake.on.set(event, listener),
    request: (method: string, params: Record<string, unknown>) => {
      if (fake.off) return Promise.reject(new Error("off"));
      if (method === "routine_list") return Promise.resolve(fake.rows);
      if (method === "routine_runs") return Promise.resolve([{ id: "r", startedAt: 1, finishedAt: 2, status: "ok", trigger: "schedule", report: "Told" }]);
      fake.kept.push(params);
      return Promise.resolve(fake.answers({ ...params, id: params.id ?? "made", runsJson: "[]" }));
    },
  },
}));
vi.mock("../lib/client/registry", () => ({
  LOCAL: "local",
  envsOf: () => ["local"],
  envOfSession: () => "local",
  linkOf: () => null,
  onConnected: (hook: (env: string) => void) => fake.connected.push(hook),
  subscribeLinks: () => {},
}));

const NOW = new Date(2026, 11, 23, 10, 40).getTime();
const HOUR = 3_600_000;
const plan = (over: Partial<Plan> = {}): Plan => ({ ...newPlan(NOW), ...over });
const every3h = plan({ repeat: "hours", hours: 3 });
const routine = (over: Partial<Routine>) => ({ id: "a", sessionId: "bot", name: "Sweep", enabled: true, prompt: "Go", schedule: storedPlan(every3h), nextRunAt: NOW + HOUR, runsJson: "[]", createdBy: null, ...over });
const form = (over: object = {}) => ({ name: "Sweep", prompt: "Go", bot: "bot", plan: every3h, ...over });

let routines: typeof import("./routines");
const settle = () => vi.advanceTimersByTimeAsync(0);
const row = () => routines.useRoutines.getState().rows.a;
const sent = () => (fake.kept as { nextRunAt: number | null }[]).at(-1)!.nextRunAt;
const have = async (over: Partial<Routine> = {}) => {
  fake.rows = [{ routine: routine(over), session: { workspaceId: "w" }, timeZone: "Asia/Tokyo" }];
  routines.watchRoutines("w");
  await settle();
};

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.resetModules();
  Object.assign(fake, { connected: [], off: false, kept: [], answers: (made: Record<string, unknown>) => made });
  routines = await import("./routines");
});

describe("the next run", () => {
  it("stays when what is saved is not its schedule", async () => {
    await have();
    await routines.saveRoutine("w", "a", form(), form({ name: "Clean" }));
    expect(row()).toMatchObject({ name: "Clean", timeZone: "Asia/Tokyo" });
    expect(sent()).toBe(NOW + HOUR);
  });

  it("is another with another schedule, or once it is on again", async () => {
    await have();
    await routines.saveRoutine("w", "a", form(), form({ plan: plan({ repeat: "hours", hours: 5 }) }));
    expect(sent()).toBe(NOW + 5 * HOUR);
    await routines.turnRoutine("w", "a", false);
    expect(sent()).toBeNull();
    await routines.turnRoutine("w", "a", true);
    expect(sent()).toBe(NOW + 5 * HOUR);
  });

  it("is never one that has passed: it would run again", async () => {
    await have({ nextRunAt: NOW - 1 });
    await routines.saveRoutine("w", "a", form(), form({ name: "Clean" }));
    expect(sent()).toBe(NOW + 3 * HOUR);
  });

  it("is the one its machine answers", async () => {
    fake.answers = (made) => ({ ...made, nextRunAt: NOW + 7 * HOUR });
    await have();
    await routines.turnRoutine("w", "a", false);
    await routines.turnRoutine("w", "a", true);
    expect(row()!.nextRunAt).toBe(NOW + 7 * HOUR);
  });
});

it("reads the runs again once their machine is back", async () => {
  await have();
  fake.off = true;
  const stop = routines.watchRuns("a");
  await settle();
  expect(routines.useRoutinesAsked.getState().runs.a).toEqual({ list: [], told: false });
  fake.off = false;
  for (const hook of fake.connected) hook("local");
  await settle();
  expect(routines.useRoutinesAsked.getState().runs.a).toMatchObject({ told: true, list: [{ report: "Told" }] });
  stop();
});

it("says what went wrong as it was saved apart from the rest, and saving it ends what was wrong before", async () => {
  await have();
  const { savingOf } = await import("./attempts");
  fake.off = true;
  await routines.runRoutine("a");
  expect(await routines.saveRoutine("w", "a", form(), form({ name: "Evening" }))).toBe(false);
  expect(Object.keys(routines.useRoutinesAsked.getState().problems)).toEqual(["a", savingOf("a")]);
  fake.off = false;
  expect(await routines.saveRoutine("w", "a", form(), form({ name: "Evening" }))).toBe(true);
  expect(routines.useRoutinesAsked.getState().problems).toEqual({});
});

it("says what went wrong by what it was tried on, until it is tried again", async () => {
  await have();
  fake.off = true;
  expect(await routines.runRoutine("a")).toBe(false);
  expect(routines.useRoutinesAsked.getState().problems.a).toBeTruthy();
  fake.off = false;
  expect(await routines.runRoutine("a")).toBe(true);
  expect(routines.useRoutinesAsked.getState().problems).toEqual({});
});
