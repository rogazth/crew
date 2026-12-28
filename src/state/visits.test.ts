import { beforeEach, expect, it, vi } from "vitest";
import type { HistoryEntry, HistoryList } from "../lib/protocol";

type Asked = HistoryList & { answer: (visits: HistoryEntry[] | null) => void };
const fake = vi.hoisted(() => ({ asked: [] as Asked[] }));
vi.mock("./browserHistory", () => ({
  listVisits: (list: HistoryList) => new Promise((answer) => fake.asked.push({ ...list, answer })),
  forgetVisit: () => {},
  forgetVisits: () => Promise.resolve(),
}));
vi.mock("./tabs", () => ({ onTabClosed: () => {} }));

const { clearVisits, lookOf, readOlder, readVisits, removeVisit, searchVisits, useLooks } = await import("./visits");

const entry = (urlKey: string, lastVisitedAt: number): HistoryEntry => ({ urlKey, url: urlKey, host: "h", title: urlKey, visitCount: 1, lastVisitedAt, workspaceId: null });
const many = (from: number, count: number) => Array.from({ length: count }, (_, at) => entry(`v${from - at}`, from - at));
const look = () => lookOf(useLooks.getState(), "w");
const keys = () => look().visits?.map(({ urlKey }) => urlKey).join(" ");
const answer = async (at: number, visits: HistoryEntry[] | null) => {
  fake.asked[at]!.answer(visits);
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(async () => {
  vi.useFakeTimers();
  useLooks.setState({}, true);
  fake.asked = [];
});

it("asks once the typing rests, and lets a late answer to an older question go", async () => {
  searchVisits("w", "a");
  await vi.advanceTimersByTimeAsync(50);
  searchVisits("w", "ab");
  await vi.advanceTimersByTimeAsync(200);
  searchVisits("w", "abc");
  await vi.advanceTimersByTimeAsync(200);
  expect(fake.asked.map(({ text }) => text)).toEqual(["ab", "abc"]);
  await answer(1, [entry("new", 2)]);
  await answer(0, [entry("old", 1)]);
  expect(keys()).toBe("new");
});

it("reads on from the last one, once at a time, until there are no more", async () => {
  void readVisits("w");
  await answer(0, many(1000, 100));
  expect(look().more).toBe(true);
  void readOlder("w");
  void readOlder("w");
  expect(fake.asked).toHaveLength(2);
  // One of the same moment as the last may be left.
  expect(fake.asked[1]!.before).toBe(902);
  await answer(1, [entry("v901", 901), entry("same", 901), entry("v5", 5)]);
  expect([look().visits!.length, look().more]).toEqual([102, false]);
});

it("lets go of a page that was read on from what is no longer the end", async () => {
  void readVisits("w");
  await answer(0, many(1000, 100));
  void readOlder("w");
  searchVisits("w", "b");
  await vi.advanceTimersByTimeAsync(200);
  await answer(2, many(2000, 100));
  void readOlder("w");
  expect(fake.asked).toHaveLength(4);
  await answer(1, many(900, 100));
  expect(look().visits).toHaveLength(100);
  await answer(3, many(1900, 100));
  expect(look().visits).toHaveLength(200);
});

it("does not bring back what was removed while an answer was on its way, unless it was gone to again", async () => {
  void readVisits("w");
  await answer(0, [entry("a", 9), entry("b", 8)]);
  void readVisits("w");
  removeVisit("a", 9);
  expect(keys()).toBe("b");
  await answer(1, [entry("a", 9), entry("b", 8)]);
  expect(keys()).toBe("b");
  void readVisits("w");
  await answer(2, [entry("a", 12), entry("b", 8)]);
  expect(keys()).toBe("a b");
  void readVisits("w");
  await clearVisits();
  await answer(3, [entry("a", 12)]);
  expect(keys()).toBe("");
});

it("says when it cannot be read, and keeps what it had", async () => {
  void readVisits("w");
  await answer(0, null);
  expect([look().failed, look().visits]).toEqual([true, null]);
  void readVisits("w");
  await answer(1, [entry("c", 9)]);
  void readVisits("w");
  await answer(2, null);
  expect(keys()).toBe("c");
});
