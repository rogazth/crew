import { beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { Look } from "./looks";

const fake = vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  return { kept, held: [] as boolean[] };
});
vi.mock("../lib/host", () => ({ crewHost: () => ({ holdOpen: (on: boolean) => fake.held.push(on) }) }));
vi.mock("../lib/pretend", () => ({ PRETENDS: false }));
vi.mock("../lib/client/registry", () => ({ LOCAL: "local" }));
vi.mock("./machineList", () => ({ useKeeper: () => "local", useMachinesSeen: () => [] }));
vi.mock("./phone.pretend", () => ({ movePhone: () => null }));
vi.mock("./looks", () => {
  const useLooks = create<{ look: Look; seen: object | null; acts: object | null }>()(() => ({
    look: "real",
    seen: null,
    acts: { show: (look: Look) => useLooks.setState({ look, seen: { others: [{ id: "looked:studio", name: "studio" }] } }) },
  }));
  return { useLooks };
});

const { isMoving, shutCentral, useCentralAsk, useCentralMove } = await import("./centralMove");
const { useLooks } = await import("./looks");
const { begins } = await import("./centralMove.pretend");
begins();

const KEPT = "crew:pretend-move";
const show = (look: Look) => useLooks.getState().acts!.show(look);
const move = () => useCentralMove.getState().move;
const begin = () => useCentralMove.getState().acts!.begin("local", { id: "looked:studio", name: "studio" }, true);

beforeEach(() => {
  vi.useFakeTimers();
  show("real");
  fake.held.length = 0;
});

describe("a move of the main computer", () => {
  it("is over the window until it is done, and the app is not closed meanwhile without a question", () => {
    show("three");
    begin();
    expect([isMoving(), useCentralAsk.getState().open, fake.held]).toEqual([true, true, [true]]);
    expect(fake.kept.has(KEPT)).toBe(true);
    vi.advanceTimersByTime(12_000);
    expect(move()).toMatchObject({ state: "done", over: 3 });
    expect(useCentralMove.getState().now).toBe("looked:studio");
    expect([fake.held, fake.kept.has(KEPT)]).toEqual([[true, false], false]);
  });

  it("stops halfway once, is left for later, and tried again comes back over the window and ends", () => {
    show("moveFails");
    begin();
    vi.advanceTimersByTime(12_000);
    expect(move()).toMatchObject({ state: "stuck", over: 1 });
    expect(fake.held).toEqual([true, false]);
    shutCentral();
    useCentralMove.getState().acts!.again();
    expect([isMoving(), useCentralAsk.getState().open]).toEqual([true, true]);
    vi.advanceTimersByTime(12_000);
    expect(move()?.state).toBe("done");
  });

  it("what it is looked at as is the way out of it", () => {
    show("moving");
    vi.advanceTimersByTime(60_000);
    expect(isMoving()).toBe(true);
    show("three");
    expect([move(), useCentralAsk.getState().open, fake.held]).toEqual([null, false, [true, false]]);
  });

  it("goes on where it was as the app opens, and only if it was begun", () => {
    show("three");
    begin();
    vi.advanceTimersByTime(3000);
    const kept = fake.kept.get(KEPT)!;
    show("real");
    expect([move(), fake.kept.has(KEPT)]).toEqual([null, false]);
    // One that is only looked at is not kept.
    show("moving");
    expect([isMoving(), fake.kept.has(KEPT)]).toEqual([true, false]);
    show("real");
    fake.kept.set(KEPT, kept);
    begins();
    expect(move()).toMatchObject({ state: "going", over: 1, to: "looked:studio" });
    vi.advanceTimersByTime(12_000);
    expect([move()?.state, fake.kept.has(KEPT)]).toEqual(["done", false]);
  });
});
