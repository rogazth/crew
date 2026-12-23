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
    /** Whether the address book was read: when not, `links` lacks machines that are in Crew. */
    read: true,
    /** What the daemon answers the next time it is asked for the address book. */
    reread: () => {},
    /** Whose accounts each machine waits for. */
    waits: new Map<string, string>(),
    /** Machines the vault refuses, and why. */
    refused: new Map<string, string>(),
    /** The machines each vault has given a token to. */
    known: [] as { id: string; name: string }[],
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

/** What a daemon answers while its accounts are on their way: it takes no other part until that ends. */
const notMoving = vi.hoisted(() => (env: string) => {
  if (net.frozen.has(env)) throw new Error(`the accounts of ${env} are on their way`);
});

const api = vi.hoisted(() => ({
  getVaultEnv: () => net.vaultEnv,
  setVaultEnv: (env: string) => (net.vaultEnv = env),
  stateGet: async (key: string) => net.state.get(key) ?? null,
  stateSet: async (key: string, value: string) => void net.state.set(key, value),
  vaultConfig: async () => ({ connectors: [] }),
  vaultJoin: vi.fn(async (member: string, join: { address: string }) => {
    net.joins.push({ member, address: join.address });
    net.refused.delete(member);
  }),
  vaultListen: async () => {},
  vaultMint: async () => ({ token: "t" }),
  vaultRetire: vi.fn((env: string) => call("retire", env, () => void (net.grants.delete(env), net.frozen.delete(env)))),
  vaultMoveOpen: vi.fn((env: string) => call("open", env, () => (notMoving(env), { key: `key of ${env}`, held: [] }))),
  vaultMoveSeal: vi.fn((env: string, { key }: { key: string }) =>
    call("seal", env, () => {
      notMoving(env);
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
  vaultMoveAbort: vi.fn((env: string, key: string) =>
    call("abort", env, () => {
      if (net.frozen.has(env) && net.frozen.get(env) !== key) throw new Error("not the move it waits on");
      net.frozen.delete(env);
    }),
  ),
  vaultMoveWait: vi.fn((env: string, { from }: { from: string }) =>
    call("wait", env, () => {
      notMoving(env);
      net.waits.set(env, from);
      // It left the old vault: it is one now, with nothing signed in.
      if (!net.grants.has(env)) net.grants.set(env, 0);
    }),
  ),
  vaultMoveForget: vi.fn((env: string) => call("forget", env, () => {})),
  vaultRevoke: vi.fn((env: string, id: string) => call(`revoke ${id} on`, env, () => {})),
  vaultStart: vi.fn(async () => {}),
  vaultStatus: vi.fn(async (id: string) => {
    await net.held.get(id);
    const joined = net.joins.filter((j) => j.member === id).at(-1)?.address ?? null;
    const key = net.frozen.get(id);
    return {
      holds: id === net.vaultEnv || net.grants.has(id),
      grants: net.grants.get(id) ?? 0,
      vaultAddress: joined,
      online: joined !== null && !net.refused.has(id),
      machines: net.known,
      refused: net.refused.has(id),
      lastDrop: net.refused.get(id) ?? null,
      waitingOn: net.waits.get(id),
      moving: key ? { key, to: "" } : null,
    };
  }),
}));

vi.mock("./api", () => api);
vi.mock("./client/registry", () => ({
  getLinks: () => net.links,
  remotesLoaded: async () => {
    if (!net.read) net.reread();
  },
  remotesRead: () => net.read,
  subscribeLinks: () => () => {},
}));
vi.mock("./client/route", () => ({ LOCAL: "local" }));
vi.mock("./host", () => ({ remotesHost: () => null }));
vi.mock("./remotes", () => ({ DEFAULT_PORT: 17877, isLoopback: () => false }));

const { awaitedBy, changeVault, connectMember, ensureMembers, finishMove, loadVault, waitedFor } = await import("../surfaces/settings/integrations/vault");

const settle = () => new Promise((done) => setTimeout(done, 0));
const hold = (id: string) => {
  let release = () => {};
  net.held.set(id, new Promise<void>((done) => (release = done)));
  return release;
};
const joinsOf = (member: string) => net.joins.filter((j) => j.member === member).map((j) => j.address);

beforeEach(async () => {
  net.links = [];
  net.read = true;
  net.reread = () => {};
  net.waits.clear();
  net.refused.clear();
  net.known = [];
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

describe("a machine the vault doesn't know any more", () => {
  const pair = (member: string) => {
    net.links = [net.machine("falcon", "100.64.0.1"), net.machine(member, "100.64.0.2")];
    net.joins = [{ member, address: "100.64.0.1:17877" }];
  };

  it("is joined again on its own, once", async () => {
    pair("dogwood");
    net.refused.set("dogwood", "refused");
    await ensureMembers();
    expect(joinsOf("dogwood")).toHaveLength(2);
    // Refused again, as when another Mac takes the same name: left for the person.
    net.refused.set("dogwood", "refused");
    await ensureMembers();
    expect(joinsOf("dogwood")).toHaveLength(2);
    await connectMember("dogwood");
    expect(joinsOf("dogwood")).toHaveLength(3);
  });

  it("is left alone when another computer uses its connection", async () => {
    pair("elder");
    net.refused.set("elder", "copy");
    await ensureMembers();
    expect(joinsOf("elder")).toHaveLength(1);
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
    expect(api.vaultMoveWait).toHaveBeenCalledWith("cedar", { config: null, from: "falcon", name: "falcon" });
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

  /** This Mac was the vault; its window closed before cedar said whether it has the accounts. */
  const cutFromThisMac = async () => {
    const mac = net.machine("local", "100.64.0.1");
    const cedar = net.machine("cedar", "100.64.0.4");
    net.links = [mac, cedar];
    net.vaultEnv = "local";
    net.grants.set("local", 2);
    net.lost.set("land", "after");
    net.lost.set("settle", "before");
    await expect(changeVault("cedar")).rejects.toThrow();
    net.lost.clear();
    net.told = [];
    return { mac, cedar };
  };

  it("a list of machines that couldn't be read gives up no move", async () => {
    const { mac, cedar } = await cutFromThisMac();
    // The window opens again, and the read of the address book fails: only this Mac is known.
    net.links = [mac];
    net.read = false;
    await loadVault();
    await ensureMembers();
    await expect(finishMove()).rejects.toThrow("cedar stopped answering");
    await settle();
    expect(net.told).toEqual([]);
    expect(list("integrations:vault-move")).toMatchObject({ to: "cedar" });
    // Read at last, the move ends as it should.
    net.reread = () => {
      net.read = true;
      net.links = [mac, cedar];
    };
    await ensureMembers();
    expect(net.vaultEnv).toBe("cedar");
    expect([...net.grants]).toEqual([["cedar", 2]]);
  });

  it("a move to a machine that really was removed is given up once the list is read", async () => {
    const { mac } = await cutFromThisMac();
    net.links = [mac];
    await loadVault();
    await ensureMembers();
    expect(net.told).toEqual(["retire local"]);
  });

  it("a list that couldn't be read forgets no old vault and takes no machine's token", async () => {
    machines();
    net.known = [{ id: "m1", name: "birch" }];
    net.state.set("integrations:vault-retire", JSON.stringify([{ id: "birch-id" }]));
    net.read = false;
    await ensureMembers();
    expect(net.told).toEqual([]);
    expect(list("integrations:vault-retire")).toEqual([{ id: "birch-id" }]);
    net.read = true;
    await ensureMembers();
    expect(net.told).toEqual(["forget falcon", "revoke m1 on falcon"]);
    expect(api.vaultMoveForget).toHaveBeenCalledWith("falcon", "birch-id");
  });

  it("starts no second vault while the list can't be read", async () => {
    const { cedar } = machines();
    net.links = [cedar];
    net.read = false;
    await expect(changeVault("cedar")).rejects.toThrow("Couldn’t read your list of machines.");
    expect(api.vaultStart).not.toHaveBeenCalled();
    expect(net.vaultEnv).toBe("falcon");
  });

  it("taking the place of a vault that is off can be asked again when the answer was lost", async () => {
    const { falcon } = machines();
    net.joins.push({ member: "cedar", address: "100.64.0.1:17877" });
    falcon.status = "offline";
    // Done there, and neither its answer nor the next one came.
    api.vaultMoveWait.mockImplementationOnce(async (env: string) => {
      net.waits.set(env, "falcon");
      net.grants.set(env, 0);
      api.vaultStatus.mockRejectedValueOnce(new Error("connection lost"));
      throw new Error("connection lost");
    });
    await expect(changeVault("cedar")).rejects.toThrow("connection lost");
    expect(net.vaultEnv).toBe("falcon");
    await changeVault("cedar");
    expect(net.vaultEnv).toBe("cedar");
    expect(api.vaultMoveWait).toHaveBeenCalledTimes(1);
    falcon.status = "online";
    await ensureMembers();
    expect([...net.grants]).toEqual([["cedar", 2]]);
  });

  it("goes on by itself when only the answer was lost", async () => {
    const { falcon } = machines();
    net.joins.push({ member: "cedar", address: "100.64.0.1:17877" });
    falcon.status = "offline";
    net.lost.set("wait", "after");
    await changeVault("cedar");
    expect(net.vaultEnv).toBe("cedar");
    expect(list("integrations:vault-retire")).toMatchObject([{ id: "falcon" }]);
  });

  it("still tells the old vault that nothing landed when no other could take its place", async () => {
    const { falcon } = machines();
    net.joins.push({ member: "cedar", address: "100.64.0.1:17877" });
    // Nothing got there, and falcon went off before it heard.
    net.lost.set("land", "before");
    net.lost.set("abort", "before");
    await expect(changeVault("cedar")).rejects.toThrow("falcon stopped answering");
    falcon.status = "offline";
    net.lost.set("wait", "before");
    await expect(changeVault("cedar")).rejects.toThrow("connection lost");
    net.lost.clear();
    falcon.status = "online";
    await ensureMembers();
    expect(using()).toEqual(["falcon"]);
  });

  /** Cedar took falcon's place while it was off. Falcon is back, and what it sealed for cedar is lost on the way. */
  const cutLate = async () => {
    const { falcon, cedar } = machines();
    const birch = net.machine("birch", "100.64.0.3");
    net.links.push(birch);
    for (const member of ["cedar", "birch"]) net.joins.push({ member, address: "100.64.0.1:17877" });
    falcon.status = "offline";
    await changeVault("cedar");
    await settle();
    falcon.status = "online";
    net.lost.set("land", "before");
    net.lost.set("settle", "before");
    await ensureMembers();
    net.lost.clear();
    expect(net.frozen.get("falcon")).toBe("key of cedar");
    return { falcon, cedar, birch };
  };

  it("an old vault that left before it heard that nothing landed still brings them, wherever the vault is by then", async () => {
    const { falcon } = await cutLate();
    // Cedar says nothing landed, and falcon is off again.
    falcon.status = "offline";
    await ensureMembers();
    await changeVault("birch");
    await settle();
    expect(net.vaultEnv).toBe("birch");
    falcon.status = "online";
    await ensureMembers();
    expect(using()).toEqual(["birch"]);
    expect(net.grants.get("birch")).toBe(2);
    expect([...net.frozen]).toEqual([]);
    expect(list("integrations:vault-retire")).toEqual([]);
  });

  it("starts no move over one whose end isn't known", async () => {
    const { cedar, birch } = await cutLate();
    const atlas = net.machine("atlas", "100.64.0.2");
    net.links.push(atlas);
    net.joins.push({ member: "atlas", address: "100.64.0.1:17877" });
    // Cedar goes off without saying; birch takes its place, and then atlas takes birch's.
    cedar.status = "offline";
    await changeVault("birch");
    await settle();
    net.grants.set("birch", 1);
    await expect(changeVault("atlas")).rejects.toThrow("cedar stopped answering");
    birch.status = "offline";
    await changeVault("atlas");
    await settle();
    birch.status = "online";
    await ensureMembers();
    expect(list("integrations:vault-move")).toMatchObject({ key: "key of cedar", from: "falcon" });
    expect(using()).toEqual(["birch"]);
    // Once cedar says, everything gets to the vault.
    cedar.status = "online";
    await ensureMembers();
    expect(using()).toEqual(["atlas"]);
    expect(net.grants.get("atlas")).toBe(3);
    expect(list("integrations:vault-retire")).toEqual([]);
  });

  it("the old vault can be the vault again after a late move that was cut", async () => {
    await cutLate();
    await changeVault("falcon");
    expect(net.vaultEnv).toBe("falcon");
    expect(using()).toEqual(["falcon"]);
    expect(net.grants.get("falcon")).toBe(2);
  });

  it("knows an old vault by its id, whatever it is called", async () => {
    const { falcon } = machines();
    const other = { ...net.machine("birch", "100.64.0.3"), name: "falcon" };
    net.links.push(other);
    expect(waitedFor({ waitingOn: "falcon", waitingFor: "old name" })).toBe("falcon");
    falcon.name = "studio";
    expect(waitedFor({ waitingOn: "falcon", waitingFor: "falcon" })).toBe("studio");
    expect(waitedFor({ waitingOn: "gone", waitingFor: "atlas" })).toBe("atlas");
    expect(waitedFor({})).toBeNull();
    const move = { key: "k", from: "falcon", to: "cedar", fromName: "falcon", toName: "cedar", late: false };
    expect(awaitedBy({ ...move, spent: true })).toBe("studio");
  });
});
