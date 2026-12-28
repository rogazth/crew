import { describe, expect, it, vi } from "vitest";
import { clockOf, momentOf, readClock, shortTime, timeInWords, timeOfDay, until, zoneSaid } from "./time";

const at = (month: number, day: number, hour = 0, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
/** A Wednesday. */
const NOW = at(12, 23, 10, 40);

describe("until", () => {
  const now = 1_000_000_000_000;
  const MIN = 60_000;

  it("says how far off a moment is, in its largest unit", () => {
    expect(until(now + 12 * MIN, now)).toBe("in 12m");
    expect(until(now + 3 * 60 * MIN, now)).toBe("in 3h");
    expect(until(now + 50 * 60 * MIN, now)).toBe("in 2d");
  });

  it("calls a moment that has come due", () => {
    expect(until(now + 30_000, now)).toBe("due");
    expect(until(now - MIN, now)).toBe("due");
  });
});

describe("times", () => {
  it.each([
    ["8", "8:00 am"],
    ["8:05 pm", "8:05 pm"],
    ["12am", "12:00 am"],
    ["12 PM", "12:00 pm"],
    ["20:15", "8:15 pm"],
    ["7.30 p.m.", "7:30 pm"],
  ])("reads %s", (text, clock) => {
    const time = readClock(text)!;
    expect(clockOf(time.hour, time.minute)).toBe(clock);
  });

  it.each(["", "25", "8:75", "13 pm", "noon"])("does not read %o", (text) => expect(readClock(text)).toBeNull());

  it("says a moment by how near it is", () => {
    expect(momentOf(at(12, 23, 8), NOW)).toBe("Today at 8:00 am");
    expect(momentOf(at(12, 24, 0, 5), NOW)).toBe("Tomorrow at 12:05 am");
    expect(momentOf(at(12, 22, 23), NOW)).toBe("Yesterday at 11:00 pm");
    expect(momentOf(at(12, 18, 8), NOW)).toBe("Friday at 8:00 am");
    expect(momentOf(at(12, 5, 8), NOW)).toBe("Dec 5 at 8:00 am");
  });

  it("says it by the clock of another zone", () => {
    const [moment, now] = [Date.parse("2026-12-24T01:30:00Z"), Date.parse("2026-12-23T22:00:00Z")];
    expect(momentOf(moment, now, "UTC")).toBe("Tomorrow at 1:30 am");
    expect(momentOf(moment, now, "America/Santiago")).toBe("Today at 10:30 pm");
    expect(momentOf(moment, now, "Asia/Kolkata")).toBe("Today at 7:00 am");
    expect(momentOf(moment, now, "Nowhere/Known")).toBe(momentOf(moment, now));
  });

  it("names a zone only when its clock is another", () => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    expect(zoneSaid(timeZone)).toBeNull();
    expect(zoneSaid(undefined)).toBeNull();
    expect(zoneSaid("Nowhere/Known")).toBeNull();
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(zoneSaid("America/Argentina/Buenos_Aires")).toBe("Buenos Aires time");
    vi.unstubAllEnvs();
  });

  it("is right where this clock jumps", () => {
    vi.stubEnv("TZ", "America/New_York");
    // 2:30 on Mar 8, 2026 is no time in New York.
    expect(timeOfDay(Date.parse("2026-03-08T02:30:00Z"), "UTC")).toBe("2:30 am");
    vi.unstubAllEnvs();
  });
});

it("says a length of time in full", () => {
  expect([120_000, 60_000, 90_500, 3_600_000, 3_661_000, 500].map(timeInWords)).toEqual(["2 minutes", "1 minute", "1 minute 30.5 seconds", "1 hour", "1 hour 1 minute 1 second", "0.5 seconds"]);
});

it("says a length of time short, for a column", () => expect([400, 12_300, 60_000, 192_900, 3_840_000, 7_200_000].map(shortTime)).toEqual(["1 s", "12 s", "1 min", "3 min 12 s", "1 h 4 min", "2 h"]));
