import { beforeEach, expect, it, vi } from "vitest";
import type { useProviders } from "./providerAccounts";

type Providers = ReturnType<typeof useProviders.getState>;
type Ask = { method: string; params: Record<string, unknown>; envId: string };
const machine = vi.hoisted(() => ({ asks: [] as Ask[], answers: {} as Record<string, unknown>, tell: {} as Record<string, (payload: unknown, envId: string) => void>, opened: [] as string[] }));
vi.mock("../lib/client", () => ({
  client: {
    request: async (method: string, params: Record<string, unknown>, envId: string) => {
      machine.asks.push({ method, params, envId });
      const answer = machine.answers[method];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    on: (event: string, tell: (payload: unknown, envId: string) => void) => void (machine.tell[event] = tell),
  },
}));
const links = [{ id: "local", info: { installed: ["claude", "codex"] } }];
vi.mock("../lib/client/registry", () => ({ LOCAL: "local", getLinks: () => links, linkOf: () => links[0], isOnMachine: () => true, subscribeLinks: () => () => {} }));
vi.mock("../lib/host", () => ({ openUrl: async (url: string) => void machine.opened.push(url) }));
vi.mock("./machineAnswers", () => ({ machineAnswers: () => "yes" }));
vi.mock("./machines", () => ({ isHere: async () => true }));

const own = { id: "own", provider: "claude", own: true, name: null, default: true, workspaces: [], status: { signedIn: true, email: "ana@acme.com", plan: "Max" } };
const other = { id: "two", provider: "claude", own: false, name: null, default: false, workspaces: [], status: { signedIn: true, email: "ana@example.com", plan: "Pro" } };
const PAGE = { loginId: "l1", verificationUrl: "https://example.com/in", takesCode: true, opensPage: false };

async function begun() {
  vi.resetModules();
  machine.asks = [];
  machine.opened = [];
  machine.answers = { provider_accounts: [own, other], provider_status: [], provider_account_create: PAGE, provider_login_start: PAGE };
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  const { create } = await import("zustand");
  const { begin } = await import("./providerAccounts.real");
  const store = create<Providers>(() => ({ read: false, accounts: [], flows: {}, sending: [], on: null, installed: [], look: null, ways: null }));
  const stop = begin(store)();
  await vi.waitFor(() => expect(store.getState().read).toBe(true));
  return { store, stop, asked: (method: string) => machine.asks.filter((ask) => ask.method === method) };
}
let on: Awaited<ReturnType<typeof begun>>;
beforeEach(async () => void (on = await begun()));

it("tells the accounts a machine is signed in to", () => {
  expect(on.store.getState().accounts).toMatchObject([
    { who: "ana@acme.com", plan: "Max", isDefault: true, out: false },
    { who: "ana@example.com", plan: "Pro", isDefault: false, out: false },
  ]);
  expect(on.store.getState().on).toEqual({ claude: ["local", "local"] });
});

it("signs in to another by its page, and lists it when the machine says it ended", async () => {
  const { store } = on;
  store.getState().ways!.signIn({ provider: "claude" }, "browser");
  await vi.waitFor(() => expect(store.getState().flows.claude).toEqual({ stage: "waiting", takesCode: true, userCode: null }));
  expect(on.asked("provider_account_create")).toHaveLength(1);
  expect(machine.opened).toEqual([PAGE.verificationUrl]);
  machine.answers.provider_accounts = [own, other, { ...other, id: "three", status: { signedIn: true, email: "ana@studio.example.com", plan: "Pro" } }];
  machine.tell["provider-login"]!({ loginId: "l1", provider: "claude", phase: "done" }, "local");
  await vi.waitFor(() => expect(store.getState().flows).toEqual({}));
  expect(store.getState().accounts).toHaveLength(3);
});

it("says why a sign in did not work, and cancels the one that is left", async () => {
  const { store } = on;
  machine.answers.provider_account_create = new Error("No network.");
  store.getState().ways!.signIn({ provider: "claude" }, "browser");
  await vi.waitFor(() => expect(store.getState().flows.claude).toEqual({ stage: "failed", problem: "No network" }));
  machine.answers.provider_account_create = PAGE;
  store.getState().ways!.tryAgain("claude");
  await vi.waitFor(() => expect(store.getState().flows.claude?.stage).toBe("waiting"));
  store.getState().ways!.leave("claude");
  expect(store.getState().flows).toEqual({});
  expect(on.asked("provider_login_cancel")[0]!.params).toEqual({ loginId: "l1" });
});

it("keeps who was in an account whose session ended", async () => {
  const { store } = on;
  machine.answers.provider_accounts = [{ ...own, status: { signedIn: false } }, other];
  machine.tell["provider-login"]!({ loginId: "elsewhere", provider: "claude", phase: "done" }, "local");
  await vi.waitFor(() => expect(store.getState().accounts.find(({ who }) => who === "ana@acme.com")?.out).toBe(true));
});

it("makes one the default, signs it out and gives it a workspace where it is", async () => {
  const { accounts } = on.store.getState();
  const ways = on.store.getState().ways!;
  const two = accounts[1]!;
  expect(await ways.makeDefault(two)).toBeNull();
  expect(on.asked("provider_account_default")[0]!.params).toEqual({ provider: "claude", id: "two" });
  expect(await ways.setWorkspace(two, "w1", true)).toBeNull();
  expect(await ways.setWorkspace(two, "w1", false)).toBeNull();
  expect(on.asked("workspace_account_set").map(({ params }) => params)).toEqual([
    { workspaceId: "w1", provider: "claude", accountId: "two" },
    { workspaceId: "w1", provider: "claude" },
  ]);
  machine.answers.provider_account_remove = new Error("It is in use.");
  expect(await ways.signOut(two)).toBe("It is in use");
  expect(on.asked("provider_account_remove")[0]!.params).toEqual({ id: "two" });
});
