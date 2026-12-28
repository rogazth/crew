import type { StoreApi } from "zustand";
import { client } from "../lib/client";
import { getLinks, isOnMachine, linkOf, LOCAL, subscribeLinks } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { openUrl } from "../lib/host";
import { accountsOf, type OnMachine, type ProviderAccount, type Seat, type Was } from "../lib/providerAccounts";
import type { AgentAccount, ProviderJob, ProviderLoginEvent, ProviderLoginFlow, ProviderStatus } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";
import { isHere } from "./machines";
import { flowKeyOf, type ProviderFlow, type SignInFor, type useProviders } from "./providerAccounts";

type Providers = ReturnType<typeof useProviders.getState>;
type Said = Omit<OnMachine, "envId" | "was">;
type Attempt = { whose: SignInFor; envId: string; page: ProviderLoginFlow | null; timer?: ReturnType<typeof setTimeout> };

/** Those with one account, which their own status tells of. */
const SINGLE = ["codex", "grok", "opencode"];
/** Those that are signed in to from here. OpenCode only does it by its own command, in a terminal. */
const SIGNS_IN = ["claude", "codex", "grok"];
/** How long a code that was taken waits to hear how its sign in ended. */
const ENDS_MS = 10_000;

/** Who was in each when last seen: one that is out no longer says. */
const KEPT = "crew:provider-was";
function readWas(): Record<string, Was> {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Record<string, Was>;
  } catch {
    return {};
  }
}
const seatKey = (envId: string, provider: string, id: string) => `${envId} ${provider} ${id}`;
const whyOf = (failure: unknown) => failureText(failure).replace(/\.$/, "");

/** The accounts each machine's own commands are signed in to, as their crewd says. */
export function begin({ getState: get, setState: set }: Pick<StoreApi<Providers>, "getState" | "setState">): () => () => void {
  const said = new Map<string, Said[]>();
  let was = readWas();
  let seats = new Map<string, Seat[]>();

  const put = (envId: string, provider: string, found: Said[]) => {
    said.set(`${envId} ${provider}`, found);
    const next = { ...was };
    for (const { id, status } of found) if (status?.signedIn && status.email) next[seatKey(envId, provider, id)] = { who: status.email, plan: status.plan ?? null };
    keepWas(next);
    show();
  };
  const keepWas = (next: Record<string, Was>) => {
    was = next;
    localStorage.setItem(KEPT, JSON.stringify(was));
  };
  const show = () => {
    const links = getLinks().toSorted((a, b) => Number(b.id === LOCAL) - Number(a.id === LOCAL));
    const all = links.flatMap(({ id: envId }) =>
      ["claude", ...SINGLE].flatMap((provider) => (said.get(`${envId} ${provider}`) ?? []).map((one): OnMachine => ({ ...one, envId, was: was[seatKey(envId, provider, one.id)] ?? null }))),
    );
    const found = accountsOf(all);
    seats = new Map(found.map(({ account, seats }) => [account.id, seats]));
    const on: Record<string, string[]> = {};
    for (const { account, seats } of found) for (const { envId, out } of seats) if (!out) (on[account.provider] ??= []).push(envId);
    set({ accounts: found.map(({ account }) => account), on });
  };

  const load = async (envId: string, provider: string, refresh: boolean) => {
    try {
      if (provider === "claude") return put(envId, provider, (await client.request<AgentAccount[]>("provider_accounts", { provider, refresh }, envId)));
      const [found] = await client.request<ProviderStatus[]>("provider_status", { refresh, providers: [provider] }, envId);
      if (found) put(envId, provider, [{ id: "own", provider, own: true, name: null, default: true, workspaces: [], ...(found.account && { status: found.account }) }]);
    } catch {
      // One that is away, or has none, keeps what it last said.
    }
  };
  const loadAll = (envId: string) => Promise.all(["claude", ...SINGLE].map((provider) => load(envId, provider, false)));

  const asked = new Set<string>();
  const look = () => {
    for (const { id } of getLinks()) {
      if (machineAnswers(id) !== "yes") asked.delete(id);
      else if (!asked.has(id)) {
        asked.add(id);
        void loadAll(id).then(() => id === LOCAL && set({ read: true }));
      }
    }
  };

  const attempts = new Map<string, Attempt>();
  /** One can end before its page is told of. */
  const ended = new Map<string, ProviderLoginEvent>();
  const say = (key: string, flow: ProviderFlow) => set({ flows: { ...get().flows, [key]: flow } });
  const end = (key: string) => {
    clearTimeout(attempts.get(key)?.timer);
    attempts.delete(key);
    set(({ flows: { [key]: _, ...flows } }) => ({ flows }));
  };
  const cancel = ({ envId, page }: Attempt) => page && void client.request("provider_login_cancel", { loginId: page.loginId }, envId).catch(() => {});
  const waitingOf = ({ takesCode, userCode }: ProviderLoginFlow): ProviderFlow => ({ stage: "waiting", takesCode, userCode: userCode || null });

  const settle = async (key: string, { phase, error, provider }: ProviderLoginEvent) => {
    const attempt = attempts.get(key)!;
    clearTimeout(attempt.timer);
    attempt.page = null;
    if (phase === "cancelled") return end(key);
    if (phase === "failed") return say(key, { stage: "failed", problem: error ? whyOf(error) : null });
    say(key, { stage: "landing" });
    await load(attempt.envId, provider, true);
    if (attempts.get(key) === attempt) end(key);
  };
  client.on("provider-login", (payload, envId) => {
    const event = payload as ProviderLoginEvent;
    if (event.phase === "pending") return;
    const mine = [...attempts].find(([, attempt]) => attempt.envId === envId && attempt.page?.loginId === event.loginId);
    if (mine) return void settle(mine[0], event);
    ended.set(event.loginId, event);
    if (event.phase === "done") void load(envId, event.provider, true);
  });
  /** Who waits for one to be installed here, by its provider. */
  const installs = new Map<string, (problem: string | null) => void>();
  const heardOf = ({ provider, action, phase, error }: ProviderJob) => {
    if (action !== "install" || phase === "running") return;
    if (phase === "done") set({ installed: [...new Set([...get().installed, provider])] });
    installs.get(provider)?.(phase === "done" ? null : error ? whyOf(error) : "Could not install it");
    installs.delete(provider);
  };
  // One was installed or removed.
  client.on("provider-job", (payload, envId) => {
    const job = payload as ProviderJob;
    if (job.phase === "done") void load(envId, job.provider, true);
    if (envId === LOCAL) heardOf(job);
  });
  const install = (provider: string) =>
    new Promise<string | null>((tell) => {
      installs.set(provider, tell);
      client.request<ProviderJob>("provider_job_start", { provider, action: "install" }, LOCAL).then(heardOf, (failure: unknown) => {
        installs.delete(provider);
        tell(whyOf(failure));
      });
  });

  /** Where a new one is signed in to: here, or on the first machine that can. */
  const placeOf = (provider: string) => {
    const has = ({ id }: { id: string }) => machineAnswers(id) === "yes" && linkOf(id)?.info?.installed.includes(provider);
    return (getLinks().find((link) => link.id === LOCAL && has(link)) ?? getLinks().find(has))?.id ?? LOCAL;
  };
  const run = async (key: string, whose: SignInFor) => {
    const { provider, accountId } = whose;
    const old = attempts.get(key);
    if (old) cancel(old);
    clearTimeout(old?.timer);
    const again = accountId === undefined ? undefined : (seats.get(accountId)?.find(({ envId, out }) => out && machineAnswers(envId) === "yes") ?? seats.get(accountId)?.[0]);
    const attempt: Attempt = { whose, envId: again?.envId ?? placeOf(provider), page: null };
    attempts.set(key, attempt);
    say(key, { stage: "opening" });
    const { envId } = attempt;
    try {
      const sameMachine = await isHere(envId);
      const isAdded = !again && provider === "claude" && get().accounts.some((one) => one.provider === provider);
      const page = await (isAdded
        ? client.request<ProviderLoginFlow>("provider_account_create", { provider, sameMachine }, envId)
        : client.request<ProviderLoginFlow>("provider_login_start", { provider, sameMachine, ...(again && !again.own && { account: again.id }) }, envId));
      attempt.page = page;
      if (attempts.get(key) !== attempt) return cancel(attempt);
      const over = ended.get(page.loginId);
      if (over) return void settle(key, over);
      if (!page.opensPage) await openUrl(page.verificationUrl);
      if (attempts.get(key) === attempt && attempt.page === page) say(key, waitingOf(page));
    } catch (failure) {
      if (attempts.get(key) !== attempt) return;
      cancel(attempt);
      say(key, { stage: "failed", problem: whyOf(failure) });
    }
  };

  /** Does the same on every machine that has it and answers. */
  const onEach = async ({ id, provider }: ProviderAccount, does: (seat: Seat) => Promise<unknown>) => {
    const mine = (seats.get(id) ?? []).filter(({ envId }) => machineAnswers(envId) === "yes");
    if (mine.length === 0) return "Can’t reach its machine";
    const done = await Promise.allSettled(mine.map(does));
    await Promise.all([...new Set(mine.map(({ envId }) => envId))].map((envId) => load(envId, provider, true)));
    const failed = done.find((one) => one.status === "rejected");
    return failed ? whyOf(failed.reason) : null;
  };

  set({
    ways: {
      waysOf: (provider) => (SIGNS_IN.includes(provider) ? ["browser"] : []),
      signIn: (whose) => void run(flowKeyOf(whose), whose),
      install,
      openAgain: (key) => {
        const page = attempts.get(key)?.page;
        if (page) void openUrl(page.verificationUrl);
      },
      askCode: (key) => say(key, { stage: "code", problem: null }),
      giveCode: (key, code) => {
        const attempt = attempts.get(key);
        if (!attempt?.page) return;
        const { page, envId } = attempt;
        const isStill = () => attempts.get(key) === attempt && attempt.page === page;
        say(key, { stage: "landing" });
        client.request("provider_login_code", { loginId: page.loginId, code: code.trim() }, envId).then(
          () => {
            if (isStill()) attempt.timer = setTimeout(() => isStill() && say(key, { stage: "failed", problem: "That sign in is over" }), ENDS_MS);
          },
          (failure: unknown) => isStill() && say(key, { stage: "code", problem: whyOf(failure) }),
        );
      },
      // None of them takes one from here.
      giveKey: () => {},
      leave: (key) => {
        const attempt = attempts.get(key);
        if (attempt) cancel(attempt);
        end(key);
      },
      tryAgain: (key) => {
        const attempt = attempts.get(key);
        if (attempt) void run(key, attempt.whose);
      },
      makeDefault: (account) => onEach(account, ({ envId, id }) => client.request("provider_account_default", { provider: account.provider, id }, envId)),
      signOut: (account) =>
        onEach(account, async ({ envId, id, own }) => {
          await client.request(own ? "provider_account_logout" : "provider_account_remove", { id }, envId);
          const gone = seatKey(envId, account.provider, id);
          keepWas(Object.fromEntries(Object.entries(was).filter(([seat]) => seat !== gone)));
        }),
      setWorkspace: (account, workspaceId, on) =>
        onEach(account, async ({ envId, id }) => {
          if (isOnMachine(workspaceId, envId)) await client.request("workspace_account_set", { workspaceId, provider: account.provider, ...(on && { accountId: id }) }, envId);
        }),
    },
  });

  return () => {
    asked.clear();
    look();
    return subscribeLinks(look);
  };
}
