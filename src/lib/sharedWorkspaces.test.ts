import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockConfirm } from "./protocol";
import type { Workspace } from "./types";

const h = vi.hoisted(() => ({ keeper: null as string | null, status: "online", asked: [] as unknown[], answered: [] as unknown[] }));
vi.mock("./client/registry", () => ({
  LOCAL: "local",
  centralOf: () => h.keeper,
  linkOf: () => ({ name: "studio", status: h.status, mismatch: false }),
  machineOfSession: (id: string) => (id === "there" ? "vps" : null),
  request: async (...args: unknown[]) => void h.asked.push(args),
}));
vi.mock("./api", () => ({ confirmAnswer: async (args: unknown) => void h.answered.push(args) }));

import { answerCard, nameAmong, whichOf } from "./sharedWorkspaces";

const rule = { id: "c1", kind: "workspaceRules" } as unknown as BlockConfirm;
const own = { id: "c2", kind: "memory" } as unknown as BlockConfirm;

beforeEach(() => Object.assign(h, { keeper: null, status: "online", asked: [], answered: [] }));

describe("answerCard", () => {
  it("is the agent's machine's to answer while its workspaces are its own, or it is Central", async () => {
    await answerCard("there", rule, true);
    h.keeper = "vps";
    await answerCard("there", rule, true);
    expect(h.asked).toEqual([]);
    expect(h.answered).toHaveLength(2);
  });

  it("is Central's when the agent runs on another machine, and only for what is shared", async () => {
    h.keeper = "central";
    await answerCard("there", rule, true);
    await answerCard("there", own, true);
    expect(h.asked).toEqual([["central_proposal_decide", { id: "c1", approve: true }, "central"]]);
    expect(h.answered).toEqual([{ sessionId: "there", confirmId: "c2", apply: true }]);
  });

  it("with Central off says which machine to turn on, and still takes a no", async () => {
    Object.assign(h, { keeper: "central", status: "offline" });
    await expect(answerCard("there", rule, true)).rejects.toThrow("studio is off");
    await answerCard("there", rule, false);
    expect(h.asked).toEqual([]);
    expect(h.answered).toEqual([{ sessionId: "there", confirmId: "c1", apply: false }]);
  });
});

describe("names of two to join", () => {
  const one = { id: "a", name: "Launch" } as Workspace;
  const same = { id: "b", name: " launch" } as Workspace;
  const other = { id: "c", name: "Press" } as Workspace;
  const on = (id: string) => (id === "a" ? ["This Mac"] : ["studio", "vps"]);

  it("are enough while they differ", () => {
    expect(whichOf(one, other, on)).toBe("Launch");
    expect(nameAmong(one, [one, other], on)).toBe("Launch");
  });

  it("carry their machines when they are the same", () => {
    expect(whichOf(same, one, on)).toBe("the one on studio, vps");
    expect(nameAmong(one, [one, same], on)).toBe("Launch on This Mac");
    expect(nameAmong(one, [one, same], () => [])).toBe("Launch");
  });
});
