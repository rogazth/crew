import { beforeEach, describe, expect, it, vi } from "vitest";
import { rowsIn } from "../lib/searchRows";

type Ask = (method: string, params: { cwd: string; sessionIds: string[] }) => Promise<unknown>;
const fake = vi.hoisted(() => ({ ask: (async () => null) as Ask, envs: ["local"], away: "", status: {} as Record<string, string>, links: () => {} }));
vi.mock("../lib/client", () => ({ client: { request: (method: string, params: never) => fake.ask(method, params), on: () => () => {} } }));
vi.mock("../lib/client/registry", () => ({
  LOCAL: "local",
  envOfSession: (id: string) => (id === fake.away ? "devbox" : "local"),
  envsOf: () => ["local"],
  getLinks: () => fake.envs.map((id) => ({ id })),
  subscribeLinks: (hear: () => void) => (fake.links = hear),
}));
vi.mock("./machineAnswers", () => ({ machineAnswers: (env: string) => fake.status[env] ?? "yes" }));
vi.mock("./machines", () => ({ machineName: (env: string) => env }));
vi.mock("./fileRoots", () => ({ fileRootOf: (id: string) => ({ envId: "local", path: `/${id}` }), mainFolder: (id: string) => `/${id}`, useFileRoot: () => ({ path: "/x" }) }));
vi.mock("./sessions", () => {
  const state = { lists: { w1: { bots: [], sessions: ["s1"] }, w2: { bots: [], sessions: ["s2"] } }, rows: { s1: {}, s2: {} } };
  return { untilListed: async () => {}, useSessions: { getState: () => state } };
});
vi.mock("./workspaces", () => ({ useWorkspaces: { getState: () => ({ list: [{ id: "w1" }, { id: "w2" }] }) } }));
vi.mock("./tabs", () => ({ openTab() {}, searchTab() {} }));
vi.stubGlobal("window", globalThis);
vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });

const after = (ms: number) => new Promise((done) => setTimeout(done, ms));
const hit = (sessionId: string) => ({ sessionId, pos: 1, at: 1, role: "user", snippet: "walrus" });
const file = (cwd: string) => ({ files: [{ path: `${cwd}/a.ts`, relative: "a.ts", lines: [1, 2, 3, 4, 5].map((line) => ({ line, preview: "walrus", previewStart: 0, ranges: [[0, 6]] })) }], matches: 5, truncated: false, cancelled: false });
/** A crewd whose searches take a while. */
const slow = (ms: number): Ask => async (method, params) => {
  if (method === "messages_search") return after(ms).then(() => [hit(params.sessionIds[0]!)]);
  if (method === "search_files") return after(ms).then(() => file(params.cwd));
  return method === "library_workspace" ? { files: [] } : [];
};

beforeEach(async () => {
  vi.resetModules();
  ((await import("./sessions")).useSessions.getState() as unknown as { lists: { w1: { sessions: string[] } } }).lists.w1.sessions = ["s1"];
  Object.assign(fake, { envs: ["local"], away: "", status: {} });
});

const found = (look: { landed: { sections: readonly { of: string; groups: readonly unknown[] }[] } | null }) => look.landed?.sections.map(({ of, groups }) => `${of} ${groups.length}`);

describe("a search of one workspace while another's is on its way", () => {
  it("has all that each was asked, files and messages", async () => {
    fake.ask = slow(50);
    const { lookFor, lookOf, useSearch } = await import("./search");
    lookFor("w1", { text: "wal" }, true);
    await after(10);
    lookFor("w1", { text: "walrus" }, true);
    await after(10);
    lookFor("w2", { text: "walrus" }, true);
    await after(10);
    lookFor("w2", { text: "walruses" }, true);
    await after(300);
    for (const id of ["w1", "w2"]) expect(found(lookOf(useSearch.getState(), id))).toEqual(["messages 1", "files 1"]);
  });
});

describe("what comes from a machine that was off", () => {
  it("leaves what was there as it was, whole", async () => {
    fake.envs = ["local", "devbox"];
    fake.away = "s2";
    fake.status = { devbox: "no" };
    // The only chat is on the machine that is off.
    fake.ask = slow(1);
    const sessions = (await import("./sessions")).useSessions.getState() as unknown as { lists: { w1: { sessions: string[] } } };
    sessions.lists.w1.sessions = [];
    const { ALL, lookFor, lookOf, useSearch } = await import("./search");
    const rows = () => {
      const { landed } = lookOf(useSearch.getState(), "w1");
      return rowsIn(landed!.sections, "all", {}, landed!.parted!).map(({ key }) => key);
    };
    lookFor("w1", { text: "walrus", scope: ALL }, true);
    await after(100);
    const before = rows();
    expect(before).toHaveLength(6);
    fake.status = {};
    fake.links();
    await after(100);
    expect(rows().slice(0, before.length)).toEqual(before);
    expect(rows().length).toBeGreaterThan(before.length);
  });
});

describe("older messages that come after files did", () => {
  it("go under the files, which are in sight", async () => {
    let page = 0;
    fake.ask = async (method, params) => {
      if (method === "messages_search") return page++ === 0 ? Array.from({ length: 500 }, (_, pos) => ({ ...hit("s1"), pos })) : after(400).then(() => [{ ...hit("s1"), pos: 900 }]);
      return method === "search_files" ? after(900).then(() => file(params.cwd)) : slow(1)(method, params);
    };
    const { lookFor, lookOf, moreMessages, useSearch } = await import("./search");
    const sections = () => lookOf(useSearch.getState(), "w1").landed?.sections.map(({ of }) => of);
    lookFor("w1", { text: "walrus" }, true);
    await after(750);
    expect(sections()).toEqual(["messages"]);
    moreMessages("w1");
    await after(600);
    expect(sections()).toEqual(["messages", "files", "messages"]);
  });
});
