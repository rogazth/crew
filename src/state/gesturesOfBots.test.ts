import { describe, expect, it, vi } from "vitest";
import type { HarnessEvent } from "../lib/protocol";

vi.mock("./newBots", () => ({ useNewBot: { getState: () => ({ making: false }) } }));
vi.mock("./onScreen", () => ({ chatWord: (id: string) => `chat:${id}`, onScreenChange: () => {}, onScreenNow: () => new Set() }));
vi.mock("./browserAccess", () => ({ useAccess: { subscribe: () => {} } }));

const { happeningOf } = await import("./gesturesOfBots");
const of = (event: HarnessEvent) => happeningOf(event);

describe("what an event of a chat means for its bot's face", () => {
  it("is told by the person, not by another bot nor by Crew", () => {
    expect(of({ type: "user.message", text: "hi" })).toBe("told");
    expect(of({ type: "user.message", text: "hi", hidden: true })).toBeNull();
    expect(of({ type: "user.message", text: "hi", fromBot: { id: "b", name: "B" } })).toBeNull();
  });

  it("asks, and is answered or refused", () => {
    expect(of({ type: "approval.requested", requestId: 1, name: "Bash", title: "rm" })).toBe("asks");
    expect(of({ type: "question.requested", requestId: 1, questions: [] })).toBe("asks");
    expect(of({ type: "approval.resolved", requestId: 1, decision: "always" })).toBe("answered");
    expect(of({ type: "approval.resolved", requestId: 1, decision: "deny" })).toBe("refused");
    // The turn was stopped: nobody said no.
    expect(of({ type: "approval.resolved", requestId: 1, decision: "cancelled" })).toBeNull();
    expect(of({ type: "question.resolved", requestId: 1, answers: null })).toBeNull();
  });

  it("says nothing of what is written or read", () => {
    expect(of({ type: "message.delta", text: "a" })).toBeNull();
    expect(of({ type: "turn.completed" })).toBeNull();
  });
});
