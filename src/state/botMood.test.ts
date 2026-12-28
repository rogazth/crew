import { describe, expect, it } from "vitest";
import { moodOf } from "./botMood";

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const calm = { light: undefined, doing: undefined, told: false, off: false, at: NOW - DAY };

describe("what a bot's face shows", () => {
  it("rests, and sleeps once nothing was heard of it in a week", () => {
    expect(moodOf(calm, NOW)).toBe("rests");
    expect(moodOf({ ...calm, at: NOW - 8 * DAY }, NOW)).toBe("sleeps");
  });

  it("works, and tells at what", () => {
    expect(moodOf({ ...calm, light: "working" }, NOW)).toBe("works");
    expect(moodOf({ ...calm, light: "working", doing: "writes" }, NOW)).toBe("writes");
    // What it was on does not outlive its turn.
    expect(moodOf({ ...calm, light: "unread", doing: "writes" }, NOW)).toBe("pleased");
  });

  it("waits for the person however long that takes", () => {
    expect(moodOf({ ...calm, light: "asks", at: NOW - 30 * DAY }, NOW)).toBe("asks");
    expect(moodOf({ ...calm, light: "stopped", at: NOW - 30 * DAY }, NOW)).toBe("stopped");
  });

  it("listens to whoever writes to it, unless it is at something", () => {
    expect(moodOf({ ...calm, told: true }, NOW)).toBe("listens");
    expect(moodOf({ ...calm, told: true, light: "unread" }, NOW)).toBe("listens");
    expect(moodOf({ ...calm, told: true, at: NOW - 30 * DAY }, NOW)).toBe("listens");
    expect(moodOf({ ...calm, told: true, light: "working" }, NOW)).toBe("works");
    expect(moodOf({ ...calm, told: true, light: "asks" }, NOW)).toBe("asks");
  });

  it("sleeps while its machine is off, whatever it was on", () => {
    expect(moodOf({ ...calm, light: "working", off: true }, NOW)).toBe("sleeps");
  });
});
