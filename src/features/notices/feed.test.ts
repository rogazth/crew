import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../state/front", () => ({ isInFront: () => true, onFront: () => {} }));
vi.stubGlobal("document", { querySelector: () => null });

const { closeToast, showToast, useToasts } = await import("../../state/toasts");
const { feed, stack } = await import("./feed");

/** What the stack has, by title, the one in front first. */
let up: { id: string; title: string }[] = [];
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  up = [];
  vi.spyOn(stack, "add").mockImplementation((toast) => {
    up.unshift({ id: toast.id!, title: toast.data!.said.title });
    return toast.id!;
  });
  vi.spyOn(stack, "close").mockImplementation((id) => void (up = up.filter((one) => one.id !== id)));
  vi.spyOn(stack, "update").mockImplementation(() => {});
  stop = feed();
});
afterEach(() => {
  stop();
  for (const { id } of useToasts.getState().list) closeToast(id);
  vi.restoreAllMocks();
});

const titles = () => up.map(({ title }) => title).join();

it("has five at most, what waits for the person before the rest, and the newest in front", () => {
  for (const title of ["a", "b"]) showToast({ title, waits: true });
  for (let at = 1; at <= 40; at += 1) showToast({ title: `ask ${at}`, waits: true });
  showToast({ title: "ended" });
  vi.advanceTimersByTime(2000);
  expect(up).toHaveLength(5);
  expect(titles().split(",").sort()).toEqual(["ask 36", "ask 37", "ask 38", "ask 39", "ask 40"]);
});

it("brings a newer one in front at once, and pushes out no more than one in a while", () => {
  for (const title of ["1", "2", "3", "4", "5"]) showToast({ title, waits: true });
  vi.advanceTimersByTime(1000);
  showToast({ title: "6", waits: true });
  expect(titles()).toBe("6,5,4,3,2");
  showToast({ title: "7", waits: true });
  showToast({ title: "8", waits: true });
  expect(titles()).toBe("6,5,4,3,2");
  vi.advanceTimersByTime(300);
  expect(titles()).toBe("8,6,5,4,3");
  vi.advanceTimersByTime(300);
  expect(titles().split(",").sort()).toEqual(["4", "5", "6", "7", "8"]);
});

it("gives the next one when one leaves", () => {
  const ids = ["1", "2", "3", "4", "5", "6"].map((title) => showToast({ title, waits: true }));
  vi.advanceTimersByTime(1000);
  closeToast(ids[5]!);
  expect(titles()).toBe("1,5,4,3,2");
});

it("counts the time of one that waits only while it is in front, so every one is read", () => {
  const all = ["1", "2", "3", "4", "5", "6", "7", "8"];
  for (const title of all) showToast({ title, waits: true });
  const read = new Set<string>();
  for (let second = 0; second < 90; second += 1) {
    if (up[0]) read.add(up[0].title);
    // Each of them has its whole time in front.
    vi.advanceTimersByTime(1000);
    if (second === 30) expect(useToasts.getState().list.length).toBeGreaterThanOrEqual(4);
  }
  expect([...read].sort()).toEqual(all);
  expect(up).toEqual([]);
});
