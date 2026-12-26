import { describe, expect, it } from "vitest";
import { NOTICE_DEFAULTS, parseNoticePrefs } from "./noticePrefs";

const parsed = (value: unknown) => parseNoticePrefs(JSON.stringify(value));

describe("what the person chose of notices", () => {
  it("is the default while nothing was, or it can't be read", () => {
    for (const raw of [null, "not json", "null", "3"]) expect(parseNoticePrefs(raw)).toEqual(NOTICE_DEFAULTS);
  });

  it("keeps what was saved and fills in what was not", () => {
    const { enabled, volume, kinds } = parsed({ enabled: false, volume: 30, kinds: { done: { enabled: false, sound: "bubble" } } });
    expect([enabled, volume, kinds.done, kinds.approval]).toEqual([false, 30, { enabled: false, sound: "bubble" }, NOTICE_DEFAULTS.kinds.approval]);
  });

  it("reads what older windows saved: a switch by its first name, the sounds there were then", () => {
    const { kinds } = parsed({ kinds: { done: { banner: false, sound: "ping" }, error: { enabled: true, sound: "custom" } } });
    expect(kinds.done).toEqual({ enabled: false, sound: "pop-up" });
    expect(kinds.error.sound).toBe(NOTICE_DEFAULTS.kinds.error.sound);
  });

  it("drops what makes no sense", () => {
    const { volume, kinds, ...rest } = parsed({ volume: 400, pausedUntil: 1, kinds: { error: { enabled: "yes", sound: 3 } } });
    expect(volume).toBe(100);
    expect(kinds.error).toEqual(NOTICE_DEFAULTS.kinds.error);
    expect(rest).not.toHaveProperty("pausedUntil");
  });
});
