import { describe, expect, it } from "vitest";
import type { Block } from "./blocks";
import { answerOf, askOf, failureOf, saidLast } from "./lastSaid";

const block = (role: Block["role"], text: string, more: Partial<Block> = {}): Block => ({ id: text, role, text, ...more });

describe("what a turn said", () => {
  it("is the first line of its last words, plain", () => {
    expect(answerOf([block("user", "hi"), block("assistant", "Looking"), block("tool", "ls"), block("assistant", "## **Done**, says [@Ana](crew:1)\n\nMore")])).toBe("Done, says @Ana");
    expect(answerOf([block("assistant", "First bubble\n---\nSecond")])).toBe("First bubble");
  });

  it("is not what an earlier turn said", () => {
    expect(answerOf([block("assistant", "Old"), block("user", "go"), block("tool", "ls")])).toBe("");
  });

  it("is nothing to tell when it ended quiet, or with what was told as it was sent", () => {
    expect(answerOf([block("assistant", "Old"), block("assistant", "NO_REPLY")])).toBeNull();
    expect(answerOf([block("assistant", "x", { hidden: true })])).toBeNull();
    expect(answerOf([block("assistant", "Here you go", { sent: true })])).toBeNull();
  });
});

it("says why it failed", () => {
  expect(failureOf([block("system", "Overloaded", { kind: "error" }), block("system", "A note", { kind: "note" })])).toBe("Overloaded");
  expect(failureOf([block("assistant", "Hm")])).toBe("");
});

it("says what it waits for: the last thing it asked that nobody answered", () => {
  const approval = (text: string, decided?: "allow") => block("approval", text, { approval: { requestId: 1, name: "Bash", ...(decided && { decided }) } });
  expect(askOf([approval("npm publish"), approval("ls", "allow")])).toEqual({ kind: "approval", text: "Asks for permission: npm publish" });
  expect(askOf([block("question", "Refunds", { question: { requestId: 2, questions: [{ id: "q", header: "Refunds", question: "Allow them?", options: [] } as never] } })])).toEqual({ kind: "needs-input", text: "Asks: Allow them?" });
  expect(askOf([approval("ls", "allow")])).toBeNull();
});

describe("the last thing said", () => {
  it("is of whoever said it", () => {
    expect(saidLast([block("user", "go"), block("assistant", "**Done**"), block("tool", "ls")], false)).toBe("Done");
    expect(saidLast([block("assistant", "Old"), block("user", "go on")], true)).toBe("You: go on");
  });

  it("is no note of a turn, but what was sent in it", () => {
    expect(saidLast([block("user", "go"), block("assistant", "Looking"), block("tool", "ls")], true)).toBe("You: go");
    expect(saidLast([block("user", "go"), block("assistant", "Here", { sent: true }), block("assistant", "Looking")], true)).toBe("Here");
    expect(saidLast([block("assistant", "Here", { sent: true }), block("assistant", "Note"), block("assistant", "NO_REPLY")], false)).toBe("Here");
  });

  it("is not what another bot wrote, and may be further back", () => {
    expect(saidLast([block("tool", "ls"), block("user", "a letter", { hidden: true })], false)).toBeNull();
  });
});
