import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Connector, ConnectorAccount, SignIn } from "./protocol";

// The Connectors page's store (surfaces/settings/integrations/store.ts), against
// a daemon that answers when each test says so.
const daemon = vi.hoisted(() => {
  type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };
  const deferred = <T>(): Deferred<T> => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => ((resolve = yes), (reject = no)));
    return { promise, resolve, reject };
  };
  return {
    deferred,
    vaultEnv: "local",
    list: [] as Connector[],
    pushed: null as ((connectors: Connector[]) => void) | null,
    connected: [] as ((envId: string) => void)[],
    redirects: [] as Deferred<string | null>[],
    rename: null as Deferred<void> | null,
    signInFails: null as Error | null,
  };
});

const api = vi.hoisted(() => ({
  accountRefresh: vi.fn(),
  accountRemove: vi.fn(),
  accountRename: vi.fn(() => daemon.rename!.promise),
  accountWorkspacesSet: vi.fn(async () => {}),
  builtinList: vi.fn(async () => []),
  connectorAdd: vi.fn(),
  connectorConnect: vi.fn(),
  connectorRemove: vi.fn(async () => {}),
  connectorsList: vi.fn(async () => daemon.list),
  getVaultEnv: () => daemon.vaultEnv,
  onConnectors: (listener: (connectors: Connector[]) => void) => {
    daemon.pushed = listener;
    return () => {};
  },
  signInCancel: vi.fn(async () => {}),
  toolSet: vi.fn(async () => {}),
  vaultCallback: vi.fn(),
}));
const toast = vi.hoisted(() => vi.fn());

vi.mock("./api", () => api);
vi.mock("./client/registry", () => ({
  onConnected: (hook: (envId: string) => void) => {
    daemon.connected.push(hook);
    return () => {};
  },
}));
vi.mock("./signInWindow", () => ({
  CONTINUE_SIGN_IN: "Continue on the sign-in page",
  abortSignIn: () => {},
  catchRedirect: () => {
    const next = daemon.deferred<string | null>();
    daemon.redirects.push(next);
    return next.promise;
  },
}));
vi.mock("../surfaces/settings/integrations/vault", () => ({
  ensureMembers: async () => {},
  loadVault: async () => daemon.vaultEnv,
  watchMembers: () => {},
}));
vi.mock("../surfaces/settings/ui", () => ({ toast }));

const store = await import("../surfaces/settings/integrations/store");

const settle = () => new Promise((done) => setTimeout(done, 0));

const account = (id: string, connectorId: string, patch: Partial<ConnectorAccount> = {}): ConnectorAccount => ({
  id,
  connectorId,
  label: "Work",
  identity: null,
  state: "connected",
  error: null,
  workspaces: null,
  tools: [],
  toolsOff: [],
  createdAt: 1,
  ...patch,
});

const connector = (id: string, accounts: ConnectorAccount[] = []): Connector =>
  ({ id, name: id, registryName: null, url: `https://${id}.example`, iconUrl: null, description: "", publisher: "", refused: null, builtin: null, accounts }) as unknown as Connector;

const signIn = (accountId: string): SignIn => ({ state: `state-${accountId}`, authUrl: "https://auth", redirectUri: "https://back", accountId, incognito: false });

let accounts = 0;
api.connectorConnect.mockImplementation(async ({ connectorId }: { connectorId: string }) => {
  if (daemon.signInFails) throw daemon.signInFails;
  return signIn(`${connectorId}-a${++accounts}`);
});

const accountNow = (id: string) => store.getState().connectors.flatMap((c) => c.accounts).find((a) => a.id === id);

// The store starts once, the first time something reads it.
store.subscribeConnectors(() => {});
await settle();

describe("the connectors store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    daemon.redirects = [];
    daemon.signInFails = null;
  });

  it("puts back only what a refused change touched, not a newer one", async () => {
    daemon.pushed!([connector("notes", [account("n1", "notes")])]);
    daemon.rename = daemon.deferred();
    store.actions.rename("n1", "Personal");
    store.actions.setTool("n1", "search", false);
    await settle();
    expect(accountNow("n1")).toMatchObject({ label: "Personal", toolsOff: ["search"] });
    daemon.rename.reject(new Error("offline"));
    await settle();
    expect(accountNow("n1")).toMatchObject({ label: "Work", toolsOff: ["search"] });
  });

  it("keeps what the daemon said since over a refused change", async () => {
    daemon.pushed!([connector("docs", [account("d1", "docs")])]);
    daemon.rename = daemon.deferred();
    store.actions.rename("d1", "Personal");
    daemon.pushed!([connector("docs", [account("d1", "docs", { label: "Team" })])]);
    daemon.rename.reject(new Error("offline"));
    await settle();
    expect(accountNow("d1")?.label).toBe("Team");
  });

  it("says when another account could not sign in", async () => {
    daemon.pushed!([connector("mail", [account("m1", "mail")])]);
    daemon.signInFails = new Error("The service said no.");
    store.actions.addAccount("mail", null);
    await settle();
    expect(toast).toHaveBeenCalledWith("Couldn’t sign in: The service said no.", "danger");
  });

  it("joins a second click to the install and sign-in already running", async () => {
    daemon.pushed!([]);
    api.connectorAdd.mockImplementation(async () => connector("calendar"));
    const source = { kind: "url", url: "https://calendar.example", name: null } as const;
    const [first, second] = await Promise.all([store.actions.installAndConnect(source), store.actions.installAndConnect(source)]);
    await settle();
    expect(second).toEqual(first);
    expect(api.connectorAdd).toHaveBeenCalledTimes(1);
    expect(api.connectorConnect).toHaveBeenCalledTimes(1);
    // Once it ends, a new try starts its own.
    daemon.redirects[0]!.resolve(null);
    await settle();
    const again = await store.actions.installAndConnect(source);
    expect(again.flowId).not.toBe(first.flowId);
  });

  it("keeps a connector installed for a failed sign-in while another one of it still runs", async () => {
    daemon.pushed!([]);
    api.connectorAdd.mockImplementationOnce(async () => connector("drive"));
    await store.actions.installAndConnect({ kind: "url", url: "https://drive.example", name: null });
    await settle();
    store.actions.addAccount("drive", null);
    await settle();
    expect(daemon.redirects).toHaveLength(2);
    daemon.redirects[0]!.resolve(null);
    await settle();
    expect(api.connectorRemove).not.toHaveBeenCalled();
    expect(store.getState().connectors.some((c) => c.id === "drive")).toBe(true);
    // The last one fails too: nothing signed in, so it goes.
    daemon.redirects[1]!.resolve(null);
    await settle();
    expect(api.connectorRemove).toHaveBeenCalledWith("drive");
  });

  it("reads the list again when the vault's machine comes back", async () => {
    expect(daemon.connected).toHaveLength(1);
    daemon.list = [connector("sheets")];
    daemon.connected[0]!("falcon");
    await settle();
    expect(api.connectorsList).not.toHaveBeenCalled();
    daemon.connected[0]!("local");
    await settle();
    expect(api.connectorsList).toHaveBeenCalledTimes(1);
    expect(store.getState().connectors.map((c) => c.id)).toEqual(["sheets"]);
  });
});
