import { beforeEach, expect, it, vi } from "vitest";

const wrote = vi.hoisted(() => vi.fn());
vi.mock("../lib/host", async (original) => ({ ...(await original<object>()), browserHost: () => ({ wrote }) }));
vi.mock("../lib/client/registry", async (original) => ({ ...(await original<object>()), envOfSession: (id: string) => (id.startsWith("far") ? "devbox" : "local") }));
vi.mock("./sessions", async () => ({
  onSessionsGone: () => {},
  useSessions: (await import("zustand")).create(() => ({ rows: { s: { id: "s" }, child: { id: "child", parentId: "s" }, far: { id: "far" } } })),
}));

const { hearWrote, wroteTo } = await import("./browserNos");
const { changeDraft } = await import("./drafts");

beforeEach(() => wrote.mockClear());

it("what they write from a phone counts for that chat and those it started", () => {
  hearWrote({ sessionId: "s", nonce: "phone" }, "local");
  hearWrote({ sessionId: "far" }, "devbox");
  expect(wrote.mock.calls).toEqual([["local", ["s", "child"]], ["devbox", ["far"]]]);
});

it("a machine says it of no other's chats", () => {
  hearWrote({ sessionId: "s" }, "devbox");
  hearWrote({ sessionId: "nobody" }, "devbox");
  expect(wrote).not.toHaveBeenCalled();
});

it("what this window sends counts as it is written, and not again as crewd takes it", () => {
  changeDraft("s", () => ({ out: [{ text: "one", files: [], named: [], nonce: "mine", at: 0, problem: null, taken: false, after: null, during: false }] }));
  wroteTo("s");
  hearWrote({ sessionId: "s", nonce: "mine" }, "local");
  expect(wrote).toHaveBeenCalledTimes(1);
});
