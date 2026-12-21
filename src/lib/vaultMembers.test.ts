import { beforeEach, describe, expect, it, vi } from "vitest";

// Joining machines to the vault (surfaces/settings/integrations/vault.ts) while
// machines come online and the vault moves, against daemons that answer when a
// test says so.
const net = vi.hoisted(() => {
  const machine = (id: string, host: string) => ({ id, name: id, status: "online", host, port: 17877 });
  return {
    machine,
    vaultEnv: "falcon",
    links: [] as ReturnType<typeof machine>[],
    /** Each machine's status read; held where a test parks it. */
    held: new Map<string, Promise<void>>(),
    joins: [] as { member: string; address: string }[],
    /** The accounts, where each machine has them: only one that isn't frozen may use them. */
    grants: new Map<string, number>(),
    frozen: new Map<string, string>(),
    /** What each key brought, as the machine that made it remembers. */
    landed: new Map<string, string>(),
    /** What a machine was told, in order. */
    told: [] as string[],
    state: new Map<string, string>(),
    /** Calls that fail, by name: before they reach the machine, or after it did what they ask. */
    lost: new Map<string, "before" | "after">(),
  };
});

/** Runs `work` as a call to a machine: refused while it is off, or lost where a test says so. */
const call = vi.hoisted(() => async (name: string, env: string, work: () => unknown) => {
  const link = net.links.find((l) => l.id === env);
  if (link?.status !== "online") throw new Error(`${env} is offline`);
  const lost = net.lost.get(name);
  if (lost === "before") throw new Error("connection lost");
  net.told.push(`${name} ${env}`);
  const answer = work();
  if (lost === "after") throw new Error("connection lost");
  return answer;
});

const api = vi.hoisted(() => ({
  getVaultEnv: () => net.vaultEnv,
  setVaultEnv: (env: string) => (net.vaultEnv = env),
  stateGet: async (key: string) => net.state.get(key) ?? null,
  stateSet: async (key: string, value: string) => void net.state.set(key, value),
  vaultConfig: async () => ({ connectors: [] }),
  vaultJoin: vi.fn(async (member: string, join: { address: string }) => {
    net.joins.push({ member, address: join.address });
  }),
  vaultListen: async () => {},
  vaultMint: async () => ({ token: "t" }),
  vaultRetire: vi.fn((env: string) => call("retire", env, () => void (net.grants.delete(env), net.frozen.delete(env)))),
  vaultMoveOpen: vi.fn((env: string) => call("open", env, () => ({ key: `key of ${env}`, held: [] }))),
  vaultMoveSeal: vi.fn((env: string, { key }: { key: string }) =>
    call("seal", env, () => {
      net.frozen.set(env, key);
      return { bundle: String(net.grants.get(env) ?? 0) };
    }),
  ),
  vaultMoveLand: vi.fn((env: string, { key, bundle }: { key: string; bundle: string }) =>
    call("land", env, () => {
      net.grants.set(env, (net.grants.get(env) ?? 0) + Number(bundle));
      net.landed.set(key, `receipt of ${key}`);
      return { landed: true, receipt: `receipt of ${key}` };
    }),
  ),
  vaultMoveSettle: vi.fn((env: string, key: string) =>
    call("settle", env, () => ({ landed: net.landed.has(key), receipt: net.landed.get(key) ?? null })),
  ),
  vaultMoveDone: vi.fn((env: string) => call("done", env, () => void (net.grants.delete(env), net.frozen.delete(env)))),
  vaultMoveAbort: vi.fn((env: string) => call("abort", env, () => void net.frozen.delete(env))),
  vaultMoveWait: vi.fn((env: string) => call("wait", env, () => {})),
  vaultMoveForget: vi.fn((env: string) => call("forget", env, () => {})),
  vaultRevoke: async () => {},
  vaultStart: vi.fn(async () => {}),
  vaultStatus: vi.fn(async (id: string) => {
    await net.held.get(id);
    const joined = net.joins.filter((j) => j.member === id).at(-1)?.address ?? null;
    const key = net.frozen.get(id);
    return {
      holds: id === net.vaultEnv || net.grants.has(id),
      grants: net.grants.get(id) ?? 0,
      vaultAddress: joined,
      machines: [],
      moving: key ? { key, to: "" } : null,
    };
  }),
}));

vi.mock("./api", () => api);
vi.mock("./client/registry", () => ({
  getLinks: () => net.links,
  remotesLoaded: async () => {},
  subscribeLinks: () => () => {},
}));
vi.mock("./client/route", () => ({ LOCAL: "local" }));
vi.mock("./host", () => ({ remotesHost: () => null }));
vi.mock("./remotes", () => ({ DEFAULT_PORT: 17877, isLoopback: () => false }));

const { changeVault, ensureMembers, finishMove, loadVault } = await import("../surfaces/settings/integrations/vault");

const settle = () => new Promise((done) => setTimeout(done, 0));
const hold = (id: string) => {
  let release = () => {};
  net.held.set(id, new Promise<void>((done) => (release = done)));
  return release;
};
const joinsOf = (member: string) => net.joins.filter((j) => j.member === member).map((j) => j.address);

beforeEach(async () => {
  net.links = [];
  net.state.clear();
  await loadVault();
  net.vaultEnv = "falcon";
  net.held.clear();
  net.joins = [];
  net.grants.clear();
  net.frozen.clear();
  net.landed.clear();
  net.lost.clear();
  net.told = [];
  vi.clearAllMocks();
});

describe("joining machines to the vault", () => {
  it("joins a machine that comes online while a pass runs", async () => {
    const falcon = net.machine("falcon", "100.64.0.1");
    const atlas = net.machine("atlas", "100.64.0.2");
    const birch = { ...net.machine("birch", "100.64.0.3"), status: "offline" };
    net.links = [falcon, atlas, birch];
    const release = hold("atlas");
    const first = ensureMembers();
    await settle();
    // birch comes online while atlas's status is still on its way.
    birch.status = "online";
    void ensureMembers();
    release();
    await first;
    await settle();
    expect(joinsOf("atlas")).toEqual(["100.64.0.1:17877"]);
    expect(joinsOf("birch")).toEqual(["100.64.0.1:17877"]);
  });

  it("joins nothing to the old vault once it moved", async () => {
    const falcon = net.machine("falcon", "100.64.0.1");
    const atlas = net.machine("atlas", "100.64.0.2");
    const cedar = net.machine("cedar", "100.64.0.4");
    net.links = [falcon, atlas, cedar];
    const release = hold("atlas");
    void ensureMembers();
    await settle();
    const moving = changeVault("cedar");
    await settle();
    // The change waits for the pass, which stops where it stands.
    expect(api.vaultMoveOpen).not.toHaveBeenCalled();
    release();
    await moving;
    await settle();
    expect(joinsOf("atlas")).toEqual(["100.64.0.4:17877"]);
  });
});

describe("changing the vault with accounts on it", () => {
  /** Falcon is the vault, with two accounts; cedar is on. */
  const machines = () => {
    const falcon = net.machine("falcon", "100.64.0.1");
    const cedar = net.machine("cedar", "100.64.0.4");
    net.links = [falcon, cedar];
    net.grants.set("falcon", 2);
    return { falcon, cedar };
  };
  /** The machines that could use the accounts right now. */
  const using = () => [...net.grants].filter(([env, n]) => n > 0 && !net.frozen.has(env)).map(([env]) => env);
  const list = (key: string) => JSON.parse(net.state.get(key) ?? "null") as unknown;

  it("takes them along, and the old vault deletes its own last", async () => {
    machines();
    await changeVault("cedar");
    expect(net.vaultEnv).toBe("cedar");
    expect(net.told).toEqual(["open cedar", "seal falcon", "land cedar", "done falcon"]);
    expect([...net.grants]).toEqual([["cedar", 2]]);
    expect(list("integrations:vault-move")).toBeNull();
    expect(list("integrations:vault-retire")).toEqual([]);
  });

  it("finishes when only the answer was lost", async () => {
    machines();
    net.lost.set("land", "after");
    await changeVault("cedar");
    expect(net.vaultEnv).toBe("cedar");
    expect([...net.grants]).toEqual([["cedar", 2]]);
  });

  it("goes on as it was when they never got there", async () => {
    machines();
    net.lost.set("land", "before");
    await expect(changeVault("cedar")).rejects.toThrow("connection lost");
    expect(net.vaultEnv).toBe("falcon");
    expect(using()).toEqual(["falcon"]);
  });

  it("lets no machine use them until the new one says whether it has them", async () => {
    const { cedar } = machines();
    net.lost.set("land", "after");
    net.lost.set("settle", "before");
    await expect(changeVault("cedar")).rejects.toThrow("cedar stopped answering before your accounts finished moving.");
    expect(net.frozen.has("falcon")).toBe(true);
    expect(api.vaultMoveAbort).not.toHaveBeenCalled();
    // Still off, then back.
    cedar.status = "offline";
    await expect(finishMove()).rejects.toThrow("cedar stopped answering");
    expect(net.vaultEnv).toBe("falcon");
    cedar.status = "online";
    net.lost.clear();
    await finishMove();
    await settle();
    expect(net.vaultEnv).toBe("cedar");
    expect([...net.grants]).toEqual([["cedar", 2]]);
  });

  it("a window opened again finishes the move the last one left", async () => {
    machines();
    net.lost.set("land", "after");
    net.lost.set("settle", "before");
    await expect(changeVault("cedar")).rejects.toThrow();
    net.lost.clear();
    await loadVault();
    await ensureMembers();
    expect(net.vaultEnv).toBe("cedar");
    expect([...net.grants]).toEqual([["cedar", 2]]);
  });

  it("the old vault deletes its accounts when it is back, if it left before the last step", async () => {
    machines();
    net.lost.set("done", "before");
    await changeVault("cedar");
    expect(using()).toEqual(["cedar"]);
    expect(list("integrations:vault-retire")).toMatchObject([{ id: "falcon", receipt: "receipt of key of cedar" }]);
    net.lost.clear();
    await ensureMembers();
    expect([...net.grants]).toEqual([["cedar", 2]]);
    expect(list("integrations:vault-retire")).toEqual([]);
  });

  it("an old vault that is off brings them when it is back", async () => {
    const { falcon } = machines();
    net.joins.push({ member: "cedar", address: "100.64.0.1:17877" });
    falcon.status = "offline";
    await changeVault("cedar");
    expect(net.vaultEnv).toBe("cedar");
    expect(api.vaultMoveWait).toHaveBeenCalledWith("cedar", { config: null, from: "falcon" });
    expect(api.vaultMoveOpen).not.toHaveBeenCalled();
    falcon.status = "online";
    await ensureMembers();
    expect([...net.grants]).toEqual([["cedar", 2]]);
    expect(list("integrations:vault-retire")).toEqual([]);
  });

  it("a new vault removed from Crew half way gives the old one its place, signed out", async () => {
    const { falcon } = machines();
    net.lost.set("land", "after");
    net.lost.set("settle", "before");
    await expect(changeVault("cedar")).rejects.toThrow();
    net.links = [falcon];
    await finishMove();
    expect(net.vaultEnv).toBe("falcon");
    expect(net.told.at(-1)).toBe("retire falcon");
    expect(api.vaultStart).toHaveBeenCalledWith("falcon", { connectors: [] });
  });
});
