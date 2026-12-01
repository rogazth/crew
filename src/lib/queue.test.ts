import { describe, expect, it } from "vitest";
import type { Block } from "./blocks";
import type { ThreadLetter } from "./protocol";
import { sameQueue, transcriptPending, userQueue, whileWorkingOf } from "./queue";

const YOU = { id: "", name: "You", kind: "user" };
const LEAD = { id: "lead", name: "Lead", kind: "bot" };

const letter = (id: string, from: ThreadLetter["from"], queue: ThreadLetter["queue"] = "waiting", files?: string[]): ThreadLetter => ({
  id,
  from,
  to: { id: "s", name: "S" },
  kind: "message",
  text: id,
  at: 1,
  state: queue === "steering" ? "claimed" : "pending",
  queue,
  ...(files ? { files } : {}),
});

describe("what Enter does while a turn runs", () => {
  it("steers where the CLI reads it mid-turn and queues elsewhere", () => {
    expect(whileWorkingOf("claude")).toBe("steer");
    expect(whileWorkingOf("codex")).toBe("steer");
    expect(whileWorkingOf("opencode")).toBe("queue");
    expect(whileWorkingOf("grok")).toBe("queue");
  });
});

describe("the user's queue", () => {
  it("keeps the user's own letters the transcript does not show, steers first", () => {
    const blocks: Block[] = [{ id: "b", role: "user", text: "turn", letterId: "turn" }];
    const pending = [
      letter("turn", YOU, "steering"),
      letter("later", YOU, "waiting", ["/a.png"]),
      letter("report", LEAD),
      letter("now", YOU, "steering"),
    ];
    expect(userQueue(pending, blocks)).toEqual([
      { id: "now", text: "now", files: [], steering: true },
      { id: "later", text: "later", files: ["/a.png"], steering: false },
    ]);
    expect(transcriptPending(pending).map((l) => l.id)).toEqual(["turn", "now", "later", "report"]);
  });

  it("reads a queue rebuilt from the same letters as the one it was", () => {
    const pending = [letter("later", YOU, "waiting", ["/a.png"]), letter("now", YOU, "steering")];
    const blocks: Block[] = [{ id: "b", role: "assistant", text: "streaming" }];
    expect(sameQueue(userQueue(pending, blocks), userQueue(pending, [...blocks]))).toBe(true);
    expect(sameQueue(userQueue(pending, blocks), userQueue(pending.slice(1), blocks))).toBe(false);
    expect(sameQueue(userQueue(pending, blocks), userQueue([letter("later", YOU, "waiting", ["/b.png"]), pending[1]!], blocks))).toBe(false);
  });
});
