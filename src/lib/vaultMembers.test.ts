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
  };
});

const api = vi.hoisted(() => ({
  getVaultEnv: () => net.vaultEnv,
  setVaultEnv: (env: string) => (net.vaultEnv = env),
  stateGet: async () => null,
  stateSet: async () => {},
  vaultConfig: async () => null,
  vaultJoin: vi.fn(async (member: string, join: { address: string }) => {
    net.joins.push({ member, address: join.address });
  }),
  vaultListen: async () => {},
  vaultMint: async () => ({ token: "t" }),
  vaultRetire: async () => {},
  vaultRevoke: async () => {},
  vaultStart: vi.fn(async () => {}),
  vaultStatus: vi.fn(async (id: string) => {
    await net.held.get(id);
    const joined = net.joins.filter((j) => j.member === id).at(-1)?.address ?? null;
    return { holds: id === net.vaultEnv, grants: 0, vaultAddress: joined, machines: [] };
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

const { changeVault, ensureMembers } = await import("../surfaces/settings/integrations/vault");

const settle = () => new Promise((done) => setTimeout(done, 0));
const hold = (id: string) => {
  let release = () => {};
  net.held.set(id, new Promise<void>((done) => (release = done)));
  return release;
};
const joinsOf = (member: string) => net.joins.filter((j) => j.member === member).map((j) => j.address);

describe("joining machines to the vault", () => {
  beforeEach(() => {
    net.vaultEnv = "falcon";
    net.held.clear();
    net.joins = [];
    vi.clearAllMocks();
  });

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
    const moving = changeVault("cedar", () => {});
    await settle();
    // The change waits for the pass, which stops where it stands.
    expect(api.vaultStart).not.toHaveBeenCalled();
    release();
    await moving;
    await settle();
    expect(joinsOf("atlas")).toEqual(["100.64.0.4:17877"]);
  });
});
