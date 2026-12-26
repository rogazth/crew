import { afterEach, expect, it, vi } from "vitest";

/** The ids there are, the last first. */
const crewd = vi.hoisted(() => ({ files: [] as number[] }));
vi.mock("../lib/client", () => ({
  client: {
    request: async (_: string, { before, limit }: { before?: string; limit: number }) => {
      const older = crewd.files.filter((id) => !before || id < Number(before));
      const page = older.slice(0, limit);
      const files = page.map((id) => ({ id: `f${id}`, name: `n${id}.txt`, path: `/l/n${id}.txt`, size: 1, sentAt: id, given: false, missing: false, from: "a", sessionId: "s" }));
      return { files, next: older.length > limit ? String(page.at(-1)) : null, types: ["txt"], sources: [] };
    },
    on: () => () => {},
  },
}));
vi.mock("../lib/client/registry", () => ({ envsOf: () => ["local"], subscribeLinks: () => () => {} }));
vi.mock("./machineAnswers", () => ({ machineAnswers: () => "yes" }));
vi.mock("./diskNews", () => ({ onDiskNews: () => () => {} }));
vi.mock("./botReader", () => ({ isUnknown: () => false }));
vi.mock("./sessions", () => ({ useSessions: { getState: () => ({ rows: {} }) } }));
vi.mock("./tabs", () => ({ openSession: () => {} }));
vi.mock("./transcripts", () => ({ showMessage: () => {} }));

const { olderFiles, useWorkspaceLibrary, watchWorkspaceLibrary } = await import("./workspaceLibrary");

let stop = () => {};
afterEach(() => stop());

const shown = () => Object.keys(useWorkspaceLibrary.getState().w!.entries).length;
const send = (many: number) => (crewd.files = [...Array.from({ length: many }, (_, at) => crewd.files.length + many - at), ...crewd.files]);

it("leaves no gap when more than a page came while it was not looked at", async () => {
  send(6);
  stop = watchWorkspaceLibrary("w");
  await vi.waitFor(() => expect(shown()).toBe(6));
  stop();
  send(120);
  stop = watchWorkspaceLibrary("w");
  await vi.waitFor(() => expect(shown()).toBe(90));
  olderFiles("w");
  await vi.waitFor(() => expect(shown()).toBe(126));
});
