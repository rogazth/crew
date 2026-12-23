import { beforeEach, describe, expect, it, vi } from "vitest";

// The machines joining the vault as they come online, with the vault on another machine.
type Link = { id: string; name: string; status: string; host?: string; port?: number };
const world = vi.hoisted(() => ({
  links: [] as Link[],
  watchers: [] as (() => void)[],
  joined: [] as string[],
  /** Runs inside the vault's next answer, while a join is under way. */
  during: null as (() => void) | null,
}));

vi.mock("./api", () => ({
  getVaultEnv: () => "falcon",
  setVaultEnv: () => {},
  stateGet: async () => null,
  stateSet: async () => {},
  vaultRevoke: async () => {},
  vaultMint: async () => ({ token: "token", machine: {} }),
  vaultJoin: async (id: string) => void world.joined.push(id),
  vaultStatus: async (id: string) => {
    if (id === "falcon") {
      const hook = world.during;
      world.during = null;
      hook?.();
      return { holds: true, grants: 7, machines: [] };
    }
    const member = id === "local" || world.joined.includes(id);
    return { holds: !member, grants: 0, vaultAddress: member ? "100.0.0.1:17877" : null, machines: [] };
  },
}));
vi.mock("./client/registry", () => ({
  getLinks: () => world.links,
  remotesLoaded: async () => {},
  remotesRead: () => true,
  subscribeLinks: (listener: () => void) => {
    world.watchers.push(listener);
    return () => {};
  },
}));
vi.mock("./client/route", () => ({ LOCAL: "local" }));
vi.mock("./host", () => ({ remotesHost: () => null }));
vi.mock("./remotes", () => ({ DEFAULT_PORT: 17877, isLoopback: () => false }));

const mac: Link = { id: "local", name: "This Mac", status: "online" };
const vault = (status: string): Link => ({ id: "falcon", name: "falcon-heavy", status, host: "100.0.0.1", port: 17877 });
const altair: Link = { id: "altair", name: "altair", status: "online", host: "100.0.0.2", port: 17877 };
const settle = () => new Promise((done) => setTimeout(done, 5));
const show = (...links: Link[]) => {
  world.links = links;
  for (const watcher of world.watchers) watcher();
};

describe("joining the vault", () => {
  beforeEach(() => {
    vi.resetModules();
    world.watchers = [];
    world.joined = [];
    world.during = null;
  });

  async function start(...links: Link[]) {
    const { ensureMembers, watchMembers } = await import("../surfaces/settings/integrations/vault");
    world.links = links;
    void ensureMembers();
    watchMembers(() => {});
    await settle();
  }

  it("joins a machine added later, though the vault was still connecting at start", async () => {
    await start(mac, vault("connecting"));
    show(mac, vault("online"));
    await settle();
    show(mac, vault("online"), altair);
    await settle();
    expect(world.joined).toEqual(["altair"]);
  });

  it("joins a machine that comes online while the others are being joined", async () => {
    world.during = () => show(mac, vault("online"), altair);
    await start(mac, vault("online"));
    expect(world.joined).toEqual(["altair"]);
  });
});
