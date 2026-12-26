import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "../protocol";
import { inDays, readAgain, readOn, type Visits } from "./visited";

const entry = (urlKey: string, lastVisitedAt: number, title = urlKey): HistoryEntry => ({ urlKey, url: urlKey, host: "h", title, visitCount: 1, lastVisitedAt, workspaceId: null });
/** "a9 b8": each with the moment it was gone to. */
const visits = (said: string): Visits => said.split(" ").flatMap((one) => (one ? [entry(one[0]!, Number(one.slice(1)))] : []));
const said = (held: Visits) => held.map(({ urlKey, lastVisitedAt }) => `${urlKey}${lastVisitedAt}`).join(" ");

describe("what is held of the history", () => {
  it("has what was gone to since, once each, and not what is gone from the part that was read again", () => {
    const held = visits("a9 b8 c7 d6 e5");
    expect(said(readAgain(held, visits("d12 f11 a9"), false))).toBe("d12 f11 a9 b8 c7 e5");
    expect(said(readAgain(held, visits("a9 c7"), false))).toBe("a9 c7 d6 e5");
    expect(said(readAgain(held, visits("a9 c7"), true))).toBe("a9 c7");
    expect(said(readAgain(held, [], true))).toBe("");
  });

  it("leaves no hole when more came than was read", () => {
    expect(said(readAgain(visits("a9 b8"), visits("z20 y19"), false))).toBe("z20 y19");
  });

  it("is the same one when nothing changed, and so is each that did not", () => {
    const held = visits("a9 b8 c7");
    expect(readAgain(held, visits("a9 b8"), false)).toBe(held);
    expect(readAgain(held, visits("d10 a9"), false)[1]).toBe(held[0]);
    expect(readAgain(held, [entry("a", 9, "Its title, which came later")], false)[0]!.title).toBe("Its title, which came later");
  });

  it("goes on with the next page, without the ones it has", () => {
    expect(said(readOn(visits("a9 b8"), visits("b8 c8 d7")))).toBe("a9 b8 c8 d7");
  });
});

describe("the days", () => {
  const at = (month: number, day: number, hour = 12, year = 2026) => new Date(year, month - 1, day, hour).getTime();
  const now = at(12, 26, 9);

  it("are today, yesterday and then their dates", () => {
    const days = inDays([entry("a", at(12, 26, 0)), entry("b", at(12, 25, 23)), entry("c", at(12, 25, 0)), entry("d", at(12, 24)), entry("e", at(12, 30, 12, 2025))], now);
    expect(days.map(({ name, visits }) => `${name}: ${visits.map(({ urlKey }) => urlKey).join("")}`)).toEqual(["Today: a", "Yesterday: bc", "Dec 24: d", "Dec 30, 2025: e"]);
  });

  it("that did not change stay the same ones", () => {
    const held = [entry("a", at(12, 26, 8)), entry("b", at(12, 25))];
    const days = inDays(held, now);
    const next = inDays([entry("c", at(12, 26, 9)), ...held], now, days);
    expect(next[0]).not.toBe(days[0]);
    expect(next[1]).toBe(days[1]);
    expect(inDays(held, now, days)).toBe(days);
    expect(inDays(held, at(12, 27), days).map(({ name }) => name)).toEqual(["Yesterday", "Dec 25"]);
  });
});
