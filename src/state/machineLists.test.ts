import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; envId: string; name: string };
type Asked = { envId: string; answer: (rows: Row[]) => void; refuse: (why: Error) => void };

const fake = vi.hoisted(() => ({ envs: ["local"], status: {} as Record<string, string>, links: () => {}, connected: (_env: string) => {} }));
vi.mock("../lib/client/registry", () => ({
  LOCAL: "local",
  envsOf: () => fake.envs,
  linkOf: (env: string) => ({ status: fake.status[env] ?? "online", mismatch: false }),
  onConnected: (hook: (env: string) => void) => (fake.connected = hook),
  subscribeLinks: (hook: () => void) => (fake.links = hook),
}));

const { machineLists, standingOfList } = await import("./machineLists");
const row = (id: string, name = id, envId = "local"): Row => ({ id, envId, name });

let asked: Asked[];
let lists: ReturnType<typeof machineLists<Row>>;
const settle = () => vi.advanceTimersByTimeAsync(0);
const answer = async (envId: string, ...rows: Row[]) => {
  asked.splice(asked.findIndex((one) => one.envId === envId), 1)[0]!.answer(rows);
  await settle();
};
const machines = () => lists.use.getState().lists.w;
const names = () => machines()!.flatMap(({ ids }) => ids.map((id) => lists.use.getState().rows[id]!.name));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(fake, { envs: ["local"], status: {} });
  asked = [];
  lists = machineLists<Row>((_workspace, envId) => new Promise((answered, refuse) => asked.push({ envId, answer: answered, refuse })));
});

describe("one machine", () => {
  it("lays what was said meanwhile over an answer from before it", async () => {
    lists.watch("w");
    expect(standingOfList(machines())).toBe("loading");
    lists.hear("w", row("b", "made"));
    lists.drop("c");
    await answer("local", row("a"), row("b", "old"), row("c"));
    expect(names()).toEqual(["a", "made"]);
  });

  it("lets go of what was said once it has an answer", async () => {
    lists.watch("w");
    await answer("local", row("a"));
    lists.drop("a");
    lists.hear("w", row("b"));
    lists.reload();
    await answer("local", row("a"));
    expect(names()).toEqual(["a"]);
  });

  it("changes only the one that changed", async () => {
    lists.watch("w");
    await answer("local", row("a"), row("b"));
    const { rows, lists: before } = lists.use.getState();
    lists.reload("local");
    await answer("local", row("a"), row("b", "new"));
    const now = lists.use.getState();
    expect(now.rows.a).toBe(rows.a);
    expect(now.rows.b!.name).toBe("new");
    expect(now.lists).toBe(before);
  });

  it("forgets the ones an answer does not name", async () => {
    lists.watch("w");
    await answer("local", row("a"), row("b"));
    lists.reload();
    await answer("local", row("b"));
    expect(names()).toEqual(["b"]);
    expect("a" in lists.use.getState().rows).toBe(false);
  });

  it("says it failed only while nothing is there, and keeps trying", async () => {
    lists.watch("w");
    asked.shift()!.refuse(new Error("no"));
    await settle();
    expect(standingOfList(machines())).toBe("failed");
    await vi.advanceTimersByTimeAsync(1000);
    await answer("local", row("a"));
    lists.reload();
    asked.shift()!.refuse(new Error("no"));
    await settle();
    expect(standingOfList(machines())).toBe("list");
  });
});

describe("what is not asked for", () => {
  beforeEach(() => {
    lists = machineLists<Row>((_workspace, envId) => new Promise((answered, refuse) => asked.push({ envId, answer: answered, refuse })), { told: true });
  });

  it("is a list whose changes are told, when it is looked at again, nor one on its way", async () => {
    const leave = lists.watch("w");
    lists.watch("w");
    expect(asked).toHaveLength(1);
    await answer("local", row("a"));
    leave();
    lists.watch("w");
    expect(asked).toHaveLength(0);
  });

  it("is what was missed of a list nobody looks at, until somebody does", async () => {
    const leave = lists.watch("w");
    await answer("local", row("a"));
    fake.connected("local");
    await answer("local", row("a", "again"));
    leave();
    fake.connected("local");
    expect(asked).toHaveLength(0);
    lists.watch("w");
    await answer("local", row("a", "now"));
    expect(names()).toEqual(["now"]);
  });

  it("nor of a machine that is back", async () => {
    fake.envs = ["studio"];
    const leave = lists.watch("w");
    await answer("studio", row("s", "s", "studio"));
    leave();
    for (const status of ["offline", "online"]) {
      fake.status.studio = status;
      fake.links();
    }
    expect(asked).toHaveLength(0);
    expect(standingOfList(machines())).toBe("list");
    lists.look("w");
    await answer("studio", row("s", "again", "studio"));
    expect(names()).toEqual(["again"]);
  });

  it("but one that could not be read is, without waiting for its next try", async () => {
    lists.watch("w");
    asked.shift()!.refuse(new Error("no"));
    await settle();
    lists.watch("w");
    await answer("local", row("a"));
    expect(names()).toEqual(["a"]);
  });
});

describe("several machines", () => {
  beforeEach(() => {
    fake.envs = ["local", "studio"];
  });

  it("shows each one's as it comes, in the machines' order", async () => {
    lists.watch("w");
    await answer("studio", row("s", "s", "studio"));
    expect(names()).toEqual(["s"]);
    await answer("local", row("a"));
    expect(names()).toEqual(["a", "s"]);
  });

  it("keeps what one had while it is off, and reads it again when it is back", async () => {
    lists.watch("w");
    await answer("local");
    await answer("studio", row("s", "s", "studio"));
    fake.status.studio = "offline";
    fake.links();
    expect(machines()!.map(({ state }) => state)).toEqual(["ready", "off"]);
    expect(names()).toEqual(["s"]);
    fake.status.studio = "online";
    fake.links();
    await answer("studio", row("s", "again", "studio"));
    expect(machines()!.map(({ state }) => state)).toEqual(["ready", "ready"]);
    expect(names()).toEqual(["again"]);
  });

  it("is off only when all of them are, and empty when the ones that answer have none", async () => {
    fake.status.studio = "offline";
    lists.watch("w");
    await answer("local");
    expect(standingOfList(machines())).toBe("empty");
    fake.envs = ["studio"];
    fake.links();
    expect(standingOfList(machines())).toBe("off");
  });

  it("drops what a machine the workspace left had", async () => {
    lists.watch("w");
    await answer("local", row("a"));
    await answer("studio", row("s", "s", "studio"));
    fake.envs = ["local"];
    fake.links();
    expect(names()).toEqual(["a"]);
  });
});

describe("a machine the workspace left", () => {
  it("takes its rows with it", async () => {
    fake.envs = ["local", "far"];
    lists.watch("w");
    await answer("local", row("a"));
    await answer("far", row("b", "b", "far"));
    fake.envs = ["local"];
    fake.links();
    expect(Object.keys(lists.use.getState().rows)).toEqual(["a"]);
  });
});
