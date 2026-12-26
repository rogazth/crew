import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ front: true, dialog: false, hear: () => {} }));
vi.mock("./front", () => ({ isInFront: () => fake.front, onFront: (hear: () => void) => (fake.hear = hear) }));
vi.stubGlobal("document", { querySelector: () => (fake.dialog ? {} : null) });

const { changeToast, closeToast, holdToasts, showToast, useToasts } = await import("./toasts");
const titles = () => useToasts.getState().list.map(({ title }) => title).join();
const move = (is: boolean) => {
  fake.front = is;
  fake.hear();
};

beforeEach(() => {
  vi.useFakeTimers();
  for (const { id } of useToasts.getState().list) closeToast(id);
  Object.assign(fake, { front: true, dialog: false });
});

it("goes after a while, later if it waits for the person", () => {
  showToast({ title: "Asks", waits: true });
  showToast({ title: "Ended" });
  vi.advanceTimersByTime(5000);
  expect(titles()).toBe("Asks");
  vi.advanceTimersByTime(3000);
  expect(titles()).toBe("");
});

it("stops its time under the pointer, behind another window and under a dialog", () => {
  showToast({ title: "Ended" });
  vi.advanceTimersByTime(3000);
  holdToasts(true);
  vi.advanceTimersByTime(60_000);
  holdToasts(false);
  // For a moment more: the pointer may be on its way to the next.
  vi.advanceTimersByTime(200);
  expect(useToasts.getState().apart).toBe(true);
  vi.advanceTimersByTime(100);
  expect(useToasts.getState().apart).toBe(false);
  move(false);
  vi.advanceTimersByTime(60_000);
  move(true);
  expect(titles()).toBe("Ended");
  fake.dialog = true;
  vi.advanceTimersByTime(60_000);
  expect(titles()).toBe("Ended");
  fake.dialog = false;
  vi.advanceTimersByTime(1000);
  expect(titles()).toBe("");
});

it("has one of each thing, and a few in all, but none of those that wait goes for another", () => {
  showToast({ title: "Asks", about: "a", waits: true });
  showToast({ title: "Old", about: "b" });
  showToast({ title: "New", about: "b" });
  expect(titles()).toBe("New,Asks");
  for (const title of ["1", "2", "3", "4"]) showToast({ title });
  expect(titles()).toBe("4,3,2,1,Asks");
});

it("says something else in its place, with its time again, while it is up", () => {
  const id = showToast({ title: "3 more" });
  vi.advanceTimersByTime(4000);
  expect(changeToast(id, { title: "4 more" })).toBe(true);
  vi.advanceTimersByTime(4000);
  expect(titles()).toBe("4 more");
  vi.advanceTimersByTime(1000);
  expect(changeToast(id, { title: "5 more" })).toBe(false);
});
