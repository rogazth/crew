import { beforeEach, expect, it, vi } from "vitest";

const KB = 1024;

let Feed: typeof import("./terminalFeed").Feed;

/** A screen that takes a millisecond for each 32 KB. */
function screen(shown: boolean) {
  const told: number[] = [];
  let parsed = 0;
  const feed = new Feed(
    (bytes, done) => {
      vi.advanceTimersByTime(1);
      parsed += bytes.length;
      done();
    },
    (read) => told.push(read),
    shown,
  );
  return { feed, told, parsed: () => parsed };
}

beforeEach(async () => {
  // Each starts on a clock of its own.
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  vi.advanceTimersByTime(1000);
  vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw, 16));
  ({ Feed } = await import("./terminalFeed"));
  return () => vi.useRealTimers();
});

it("parses a little at once, and a flood for a part of each frame", () => {
  const { feed, parsed } = screen(true);
  feed.push(new Uint8Array(100));
  expect(parsed()).toBe(100);
  feed.push(new Uint8Array(1024 * KB));
  const inOne = parsed();
  expect(inOne).toBeLessThanOrEqual(7 * 32 * KB);
  vi.advanceTimersByTime(17);
  expect(parsed()).toBeGreaterThan(inOne);
  expect(parsed()).toBeLessThanOrEqual(inOne + 7 * 32 * KB);
  vi.advanceTimersByTime(200);
  expect(parsed()).toBe(100 + 1024 * KB);
  feed.close();
});

it("tells what is read, and never leaves its machine waiting for a word", () => {
  const { feed, told } = screen(true);
  feed.push(new Uint8Array(256 * KB));
  vi.advanceTimersByTime(200);
  // Its machine sends more once less than 32 KB are not told.
  expect(256 * KB - told.at(-1)!).toBeLessThan(32 * KB);
  feed.close();
});

it("lets one out of sight hold some, and parses it now and then", () => {
  const { feed, told, parsed } = screen(false);
  feed.push(new Uint8Array(200 * KB));
  const soon = parsed();
  feed.push(new Uint8Array(200 * KB));
  expect(parsed()).toBe(soon);
  // It goes on without a wait for what is not parsed.
  expect(told.at(-1)).toBeGreaterThan(soon);
  feed.show(true);
  vi.advanceTimersByTime(100);
  expect(parsed()).toBe(400 * KB);
  feed.close();
});

it("goes on with the others when one closes in the middle of a piece", () => {
  const stuck = new Feed(
    () => {},
    () => {},
    true,
  );
  stuck.push(new Uint8Array(10));
  const { feed, parsed } = screen(true);
  feed.push(new Uint8Array(10));
  expect(parsed()).toBe(0);
  stuck.close();
  vi.advanceTimersByTime(20);
  expect(parsed()).toBe(10);
  feed.close();
});

it("counts from where another program starts", () => {
  const { feed, told } = screen(true);
  feed.push(new Uint8Array(64 * KB));
  feed.restart(1000);
  feed.push(new Uint8Array(64 * KB));
  vi.advanceTimersByTime(50);
  expect(told.at(-1)).toBe(1000 + 64 * KB);
  feed.close();
});
