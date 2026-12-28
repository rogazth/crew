import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HarnessEvent } from "../lib/protocol";
import { endDoing, hearDoing, useDoing } from "./doing";

const now = () => useDoing.getState().a;
const hear = (event: HarnessEvent) => hearDoing("a", event);
const call = (callId: string): HarnessEvent => ({ type: "tool.started", callId, name: "Bash", title: "ls" });
const back = (callId: string): HarnessEvent => ({ type: "tool.updated", callId, status: "completed" });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  endDoing("a");
  vi.useRealTimers();
});

describe("what a bot is on, by what its machine tells", () => {
  it("thinks, works and writes along a turn, and nothing is left after it", () => {
    hear({ type: "user.message", text: "go" });
    expect(now()).toBe("thinks");
    vi.advanceTimersByTime(2000);
    hear(call("1"));
    expect(now()).toBe("works");
    vi.advanceTimersByTime(2000);
    hear(call("2"));
    hear(back("1"));
    expect(now()).toBe("works");
    hear(back("2"));
    expect(now()).toBe("thinks");
    vi.advanceTimersByTime(2000);
    hear({ type: "message.delta", text: "Done" });
    expect(now()).toBe("writes");
    // Until its status says that it is over, it does not go back to work.
    hear({ type: "turn.completed" });
    expect(now()).toBe("writes");
    endDoing("a");
    expect(now()).toBeUndefined();
  });

  it("does not jump with calls that take a moment", () => {
    hear({ type: "reasoning.delta", text: "a" });
    vi.advanceTimersByTime(2000);
    const seen: unknown[] = [];
    const stop = useDoing.subscribe(({ a }) => seen.push(a));
    for (let at = 0; at < 10; at++) {
      hear(call(String(at)));
      vi.advanceTimersByTime(100);
      hear(back(String(at)));
      vi.advanceTimersByTime(100);
    }
    stop();
    expect(seen.length).toBeLessThanOrEqual(2);
  });
});
