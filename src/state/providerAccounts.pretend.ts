import type { StoreApi } from "zustand";
import { flowKeyOf, type ProviderAccount, type ProviderFlow, type SignInFor, type SignInWay, type useProviders } from "./providerAccounts";

/**
 * Acts out the person's accounts, so that all that can happen to one can be tried without having any (state/providerAccounts.real.ts has the real
 * ones). It opens no page, asks nobody for anything and keeps no key or code: only how long one is is looked at, so that a wrong one can be had. All
 * is kept in this window.
 */
type Providers = ReturnType<typeof useProviders.getState>;
type Attempt = { whose: SignInFor; way: SignInWay; timer?: ReturnType<typeof setTimeout> };

const KEPT = "crew:pretend-providers";
const OPEN_MS = 600;
/** In its page, saying yes. Long enough to choose to bring a code instead. */
const YES_MS = 4_000;
const LAND_MS = 900;
const SEND_MS = 2_500;
const INSTALL_MS = 2_500;
/** Any real one is longer. */
const SHORT = 8;

const REST = { way: "browser", out: false, isDefault: false, workspaces: [], signsOut: true } as const;
const some = (id: string, provider: string, who: string, plan: string | null, more: Partial<ProviderAccount> = {}): ProviderAccount => ({ ...REST, id, provider, who, plan, workspaces: [], ...more });
const FIRST: ProviderAccount[] = [some("claude-1", "claude", "ana@acme.com", "Max"), some("claude-2", "claude", "ana@example.com", "Pro"), some("codex-1", "codex", "ana@acme.com", "Plus", { out: true })];
/** As it was kept, also by an earlier design of it. */
const keptOf = ({ out, way, ...one }: ProviderAccount): ProviderAccount => ({ ...REST, ...one, workspaces: one.workspaces ?? [], way: way ?? (one.plan ? "browser" : "key"), out: Boolean(out) });
/** The first of each provider is the default. */
const led = (all: ProviderAccount[]) => all.map((one) => ({ ...one, isDefault: all.find(({ provider }) => provider === one.provider) === one }));
/** What no machine has, when that is what is looked at. */
const NOT_THERE = ["grok", "opencode"];
/** Who the person turns out to be, the first that is not there yet. */
const WHO = ["ana@acme.com", "ana@example.com", "ana@studio.example.com"];
const PLANS: Record<string, string> = { claude: "Pro", codex: "Plus", grok: "SuperGrok" };

export function begin({ getState: get, setState: set, subscribe }: Pick<StoreApi<Providers>, "getState" | "setState" | "subscribe">) {
  let accounts = FIRST;
  try {
    const kept = localStorage.getItem(KEPT);
    if (kept) accounts = (JSON.parse(kept) as ProviderAccount[]).map(keptOf);
  } catch {
    // What can't be read is begun again.
  }
  subscribe((now, before) => {
    if (now.accounts !== before.accounts) localStorage.setItem(KEPT, JSON.stringify(now.accounts));
  });

  const attempts = new Map<string, Attempt>();
  const say = (key: string, flow: ProviderFlow) => set({ flows: { ...get().flows, [key]: flow } });
  const after = (key: string, ms: number, then: () => void) => {
    const attempt = attempts.get(key);
    if (!attempt) return;
    clearTimeout(attempt.timer);
    attempt.timer = setTimeout(then, ms);
  };
  const end = (key: string) => {
    clearTimeout(attempts.get(key)?.timer);
    attempts.delete(key);
    set(({ flows: { [key]: _, ...flows } }) => ({ flows }));
  };

  const sends = new Map<string, ReturnType<typeof setTimeout>>();
  const send = (provider: string) => {
    clearTimeout(sends.get(provider));
    set({ sending: [...get().sending.filter((one) => one !== provider), provider] });
    sends.set(
      provider,
      setTimeout(() => set({ sending: get().sending.filter((one) => one !== provider) }), SEND_MS),
    );
  };

  const newOf = (provider: string, way: SignInWay): ProviderAccount => {
    const had = get().accounts.filter((one) => one.provider === provider);
    const isFree = (who: string) => !had.some((one) => one.who === who);
    const id = crypto.randomUUID();
    if (way === "browser") return some(id, provider, WHO.find(isFree) ?? `ana${had.length}@example.com`, PLANS[provider] ?? null);
    let number = 1;
    while (!isFree(number === 1 ? "API key" : `API key ${number}`)) number++;
    return some(id, provider, number === 1 ? "API key" : `API key ${number}`, null, { way: "key" });
  };
  const land = (key: string) => {
    say(key, { stage: "landing" });
    after(key, LAND_MS, () => {
      const { whose, way } = attempts.get(key)!;
      const { accounts: all } = get();
      keep(whose.accountId ? all.map((one) => (one.id === whose.accountId ? { ...one, out: false } : one)) : [...all, newOf(whose.provider, way)]);
      end(key);
      send(whose.provider);
    });
  };
  const wait = (key: string) => {
    say(key, { stage: "waiting", takesCode: attempts.get(key)!.whose.provider === "claude", userCode: attempts.get(key)!.whose.provider === "claude" ? null : "KXQF-RTWB" });
    after(key, YES_MS, () => land(key));
  };
  const run = (key: string) => {
    if (attempts.get(key)!.way === "key") return say(key, { stage: "key", problem: null });
    say(key, { stage: "opening" });
    after(key, OPEN_MS, () => (navigator.onLine ? wait(key) : say(key, { stage: "failed", problem: "No connection" })));
  };

  const keep = (accounts: ProviderAccount[]) => set({ accounts: led(accounts) });
  keep(accounts);
  // As they were before none was asked for.
  let before = accounts.length > 0 ? accounts : FIRST;
  set({
    read: true,
    look: {
      missing: null,
      show: (look) => {
        Object.keys(get().flows).forEach(end);
        if (get().accounts.length > 0) before = get().accounts;
        keep(look === "none" ? [] : before);
        set(({ look: now }) => ({ installed: [], look: now && { ...now, missing: look === "missing" ? NOT_THERE : null } }));
      },
    },
    ways: {
      // OpenCode has no sign in of its own.
      waysOf: (provider) => (provider === "opencode" ? ["key"] : ["browser", "key"]),
      signIn: (whose, way) => {
        const key = flowKeyOf(whose);
        clearTimeout(attempts.get(key)?.timer);
        attempts.set(key, { whose, way });
        run(key);
      },
      // Nothing is put anywhere.
      install: async (provider) => {
        await new Promise((next) => setTimeout(next, INSTALL_MS));
        if (!navigator.onLine) return "No connection";
        set({ installed: [...get().installed, provider] });
        return null;
      },
      openAgain: wait,
      askCode: (key) => {
        clearTimeout(attempts.get(key)?.timer);
        say(key, { stage: "code", problem: null });
      },
      giveCode: (key, code) => (code.trim().length < SHORT ? say(key, { stage: "code", problem: "That code did not work" }) : land(key)),
      giveKey: (key, value) => (value.trim().length < SHORT ? say(key, { stage: "key", problem: "That key did not work" }) : land(key)),
      leave: end,
      tryAgain: run,
      makeDefault: async (account) => {
        keep([account, ...get().accounts.filter(({ id }) => id !== account.id)]);
        send(account.provider);
        return null;
      },
      signOut: async ({ id, provider }) => {
        end(flowKeyOf({ provider, accountId: id }));
        keep(get().accounts.filter((one) => one.id !== id));
        return null;
      },
      setWorkspace: async ({ id, provider }, workspaceId, on) => {
        const off = (one: ProviderAccount) => one.workspaces.filter((other) => other !== workspaceId);
        set({ accounts: get().accounts.map((one) => (one.provider !== provider ? one : { ...one, workspaces: on && one.id === id ? [...off(one), workspaceId] : off(one) })) });
        return null;
      },
    },
  });
}
