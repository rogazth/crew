import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Call = { method: string; answer: (result: unknown) => void };

/** A daemon the test answers for. The window's own answers at once; the other machine only when it is told to. */
class FakeSocket {
  static OPEN = 1;
  static far: FakeSocket;
  /** What this computer's crewd was asked, in order. */
  static here: string[] = [];
  /** True to keep the address book back; it is then what gives it. */
  static holds: boolean | (() => void) = false;
  /** What it answers with an error. */
  static fails = "";
  /** What this computer's crewd says can be asked of it. The other machine is from before that. */
  static methods: string[] | undefined;
  readyState = 1;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  calls: Call[] = [];

  constructor(readonly url: string) {
    if (url.includes("far")) FakeSocket.far = this;
    queueMicrotask(() => this.onopen?.());
  }

  say(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  send(data: string) {
    const { id, method } = JSON.parse(data) as { id?: number; method: string };
    if (id === undefined) return queueMicrotask(() => this.say({ event: "hello", payload: { protocol: 1, version: "1", caps: [], ...(this !== FakeSocket.far && { methods: FakeSocket.methods }) } }));
    const answer = (result: unknown) => this.say({ id, ok: true, result });
    if (this === FakeSocket.far) return void this.calls.push({ method, answer });
    const { key } = (JSON.parse(data) as { params?: { key?: string } }).params ?? {};
    FakeSocket.here.push(method === "state_set" ? `${method} ${key}` : method);
    const say = () => answer((method === "state_get" ? HERE[`state_get ${key}`] : HERE[method]) ?? null);
    if (FakeSocket.fails && FakeSocket.fails === (method === "state_get" ? `${method} ${key}` : method)) return queueMicrotask(() => this.say({ id, ok: false, error: { message: "database is locked" } }));
    if (method === "remote_list" && FakeSocket.holds) FakeSocket.holds = say;
    else queueMicrotask(say);
  }

  close() {}
}

const row = (id: string) => ({ id, name: id, path: `/${id}` });
const HERE: Record<string, unknown> = { remote_list: [{ id: "far", name: "far", host: "far", port: 1, user: "" }], workspace_list: [row("mine")], state_keys: [] };

vi.mock("../host", () => ({
  daemonInfo: () => Promise.resolve({ url: "ws://here", token: "t" }),
  machinesHost: () => ({ token: () => Promise.resolve("t"), endpoint: () => Promise.resolve("ws://far") }),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.here = [];
  FakeSocket.holds = false;
  FakeSocket.fails = "";
  FakeSocket.methods = undefined;
});

it("knows what each machine can be asked: by its word, or by what 0.13.1 had", async () => {
  FakeSocket.methods = ["workspace_list", "path_move"];
  const { knows, request, onConnected } = await import("./registry");
  const heard: string[] = [];
  onConnected((env) => void heard.push(env));
  // Nothing is hidden before a machine says.
  expect(knows("local", "routine_runs")).toBe(true);
  expect(knows("far", "routine_runs")).toBe(true);
  await request("workspace_list");
  await vi.waitFor(() => expect(heard).toEqual(expect.arrayContaining(["local", "far"])));
  expect(["path_move", "workspace_list", "routine_runs"].map((method) => knows("local", method))).toEqual([true, true, false]);
  expect(["path_move", "workspace_list", "routine_runs"].map((method) => knows("far", method))).toEqual([false, true, false]);
});
afterEach(() => vi.unstubAllGlobals());

it("keeps a machine's newest answer when an older one comes after it", async () => {
  const { request, onWorkspacesChanged } = await import("./registry");
  const names = async () => (await request<{ id: string }[]>("workspace_list")).map(({ id }) => id);
  const heard = vi.fn();
  onWorkspacesChanged(heard);
  expect(await names()).toEqual(["mine"]);

  const asked = () => FakeSocket.far.calls.filter(({ method }) => method === "workspace_list");
  await vi.waitFor(() => expect(asked().length).toBeGreaterThan(0));
  // One is made there with the first lists still on their way.
  const before = asked();
  FakeSocket.far.say({ event: "workspace-changed", payload: null });
  await vi.waitFor(() => expect(asked().length).toBe(before.length + 1));
  heard.mockClear();
  asked().at(-1)!.answer([row("late")]);
  await vi.waitFor(() => expect(heard).toHaveBeenCalled());
  expect(await names()).toEqual(["mine", "late"]);

  for (const { answer } of before) answer([]);
  await new Promise((done) => setTimeout(done));
  expect(await names()).toEqual(["mine", "late"]);
});

it("asks for the list and its order while the address book comes, and answers only with all of them", async () => {
  Object.assign(HERE, {
    workspace_list: [row("mine"), row("other")],
    "state_get rail_order": JSON.stringify(["theirs", "other", "mine"]),
    "state_get env:workspaces:far": JSON.stringify([row("theirs")]),
  });
  FakeSocket.holds = true;
  const { request } = await import("./registry");
  let answered: string[] | null = null;
  const asked = request<{ id: string }[]>("workspace_list").then((list) => (answered = list.map(({ id }) => id)));
  await vi.waitFor(() => expect(FakeSocket.here).toEqual(expect.arrayContaining(["remote_list", "workspace_list", "state_get"])));
  await new Promise((done) => setTimeout(done));
  // Without the address book there is no list: the first workspace of the order is another machine's.
  expect(answered).toBeNull();
  (FakeSocket.holds as unknown as () => void)();
  await asked;
  expect(answered).toEqual(["theirs", "other", "mine"]);
  // The other machine has not answered yet, so the order kept is not written over.
  expect(FakeSocket.here).not.toContain("state_set rail_order");
});

it.each(["remote_list", "state_get rail_order"])("leaves the kept order as it is when %s fails", async (what) => {
  const before = { ...HERE };
  Object.assign(HERE, { workspace_list: [row("mine"), row("other")], "state_get rail_order": JSON.stringify(["theirs", "other", "mine"]) });
  FakeSocket.fails = what;
  try {
    const { request } = await import("./registry");
    await request("workspace_list");
    if (what !== "remote_list") {
      await vi.waitFor(() => expect(FakeSocket.far.calls.some(({ method }) => method === "workspace_list")).toBe(true));
      FakeSocket.far.calls.find(({ method }) => method === "workspace_list")!.answer([row("theirs")]);
      await request("workspace_list");
    }
    await new Promise((done) => setTimeout(done, 0));
    expect(FakeSocket.here).not.toContain("state_set rail_order");
  } finally {
    for (const key of Object.keys(HERE)) delete HERE[key];
    Object.assign(HERE, before);
  }
});
