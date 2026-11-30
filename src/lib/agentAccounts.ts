// The accounts each agent CLI signs in to, per machine: the CLI's own and the
// ones Crew added, each a config folder of its own. A workspace runs on the one
// it picked, or on the default. Only Claude Code has more than one for now.
// Signing in runs on the machine (`claude auth login` in the account's folder);
// the card it was asked from shows how it goes, and the window stays put.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import * as api from "./api";
import type { AgentAccount, ProviderLoginFlow } from "./protocol";
import { refreshProvider } from "../hooks/useProviderStatus";
import { toast } from "../surfaces/settings/ui";

/** The CLI's own account, in its own config folder. */
export const OWN_ACCOUNT = "own";
/** Where an account being added signs in: it has no id until it is signed in. */
export const NEW_ACCOUNT = "new";

type Entry = { accounts: AgentAccount[] | null; loading: boolean; error: string | null };

const EMPTY: Entry = { accounts: null, loading: false, error: null };
const known = new Map<string, Entry>();
const asking = new Map<string, Promise<AgentAccount[] | null>>();
const watchers = new Set<() => void>();

const keyOf = (envId: string, provider: string) => `${envId}\n${provider}`;

function put(key: string, entry: Entry) {
  known.set(key, entry);
  watchers.forEach((watch) => watch());
}

function subscribe(watch: () => void) {
  watchers.add(watch);
  return () => {
    watchers.delete(watch);
  };
}

/** Asks the machine again; `refresh` skips its half-minute cache of who each account is. */
export function loadAccounts(envId: string, provider = "claude", refresh = false): Promise<AgentAccount[] | null> {
  const key = keyOf(envId, provider);
  const pending = asking.get(key);
  if (pending && !refresh) return pending;
  const held = known.get(key) ?? EMPTY;
  put(key, { ...held, loading: true });
  const ask = api
    .providerAccounts(envId, provider, refresh)
    .then((accounts) => {
      put(key, { accounts, loading: false, error: null });
      return accounts;
    })
    .catch((reason: unknown) => {
      // A machine that is away keeps its last answer.
      put(key, { ...(known.get(key) ?? EMPTY), loading: false, error: reason instanceof Error ? reason.message : String(reason) });
      return null;
    })
    .finally(() => {
      if (asking.get(key) === ask) asking.delete(key);
    });
  asking.set(key, ask);
  return ask;
}

/** A provider's accounts on machine `envId`, the CLI's own first; asked for once per mount. */
export function useAgentAccounts(envId: string | null, provider = "claude") {
  const key = envId ? keyOf(envId, provider) : null;
  const entry = useSyncExternalStore(subscribe, () => (key ? (known.get(key) ?? EMPTY) : EMPTY));
  useEffect(() => {
    if (envId) void loadAccounts(envId, provider);
  }, [envId, provider]);
  const refresh = useCallback(() => (envId ? loadAccounts(envId, provider, true) : Promise.resolve(null)), [envId, provider]);
  return { ...entry, refresh };
}

/** The account workspace `id` runs on, from a list `useAgentAccounts` gave. */
export function accountOf(accounts: AgentAccount[] | null, workspaceId: string): AgentAccount | undefined {
  return accounts?.find((account) => account.workspaces.includes(workspaceId)) ?? accounts?.find((account) => account.default);
}

/** Who an account is signed in as, in a few words. */
export function identityOf(account: AgentAccount): string {
  const status = account.status;
  if (!status) return "Checking…";
  if (status.signedIn === false) return "Not signed in";
  const who = status.email ?? "Signed in";
  return status.plan ? `${who} (${status.plan})` : who;
}

/**
 * Puts a workspace on an account, or with `null` back on the default, and asks
 * the machine again, so every list shows the move.
 */
export async function assignAccount(envId: string, workspaceId: string, accountId: string | null, provider = "claude") {
  await api.setWorkspaceAccount(envId, workspaceId, provider, accountId);
  const key = keyOf(envId, provider);
  const held = known.get(key);
  // The move shows at once; the machine's answer follows.
  if (held?.accounts && accountId) {
    put(key, {
      ...held,
      accounts: held.accounts.map((account) => ({
        ...account,
        workspaces:
          account.id === accountId
            ? [...account.workspaces.filter((id) => id !== workspaceId), workspaceId]
            : account.workspaces.filter((id) => id !== workspaceId),
      })),
    });
  }
  void loadAccounts(envId, provider);
}

/** `~/.claude-work` for a folder under home. */
export function shortDir(dir: string): string {
  return dir.replace(/^\/(Users|home)\/[^/]+/, "~");
}

/** Makes `accountId` the default: workspaces that picked none move to it. */
export async function makeDefault(envId: string, accountId: string, provider = "claude") {
  await api.setDefaultProviderAccount(envId, provider, accountId);
  await loadAccounts(envId, provider);
}

/* ── Signing in ── */

/**
 * A sign-in for one account: opening (asking the machine), waiting on the
 * browser, or failed. It lives as long as its dialog: closed, it is given up.
 */
export type Login = {
  phase: "opening" | "waiting" | "failed";
  flow: ProviderLoginFlow | null;
  error: string | null;
  sending: boolean;
};

const logins = new Map<string, Login>();
const loginWatchers = new Set<() => void>();
let loginList: [string, Login][] = [];
let listening = false;

function putLogin(key: string, login: Login | null) {
  if (login) logins.set(key, login);
  else logins.delete(key);
  loginList = [...logins.entries()];
  loginWatchers.forEach((watch) => watch());
}

function subscribeLogins(watch: () => void) {
  loginWatchers.add(watch);
  return () => {
    loginWatchers.delete(watch);
  };
}

/** How a sign-in ended: signed in, it is over; failed, its dialog says why. */
function listen() {
  if (listening) return;
  listening = true;
  api.onProviderLogin((event, envId) => {
    if (event.provider !== "claude") return;
    const prefix = `${envId}\n`;
    const found = [...logins].find(([key, login]) => key.startsWith(prefix) && login.flow?.loginId === event.loginId);
    if (!found) return;
    const [key, login] = found;
    void loadAccounts(envId, "claude", true);
    void refreshProvider(envId, "claude");
    if (event.phase === "done") {
      putLogin(key, null);
      toast(key === keyOf(envId, NEW_ACCOUNT) ? "Account added" : "Signed in");
    } else if (event.phase === "failed") {
      putLogin(key, { ...login, phase: "failed", error: event.error ?? "Sign-in failed", sending: false });
    } else putLogin(key, null);
  });
}

/**
 * Starts signing account `accountId` in on machine `envId`, its dialog up; the
 * CLI opens the browser where it can. `NEW_ACCOUNT` signs a new one in, added
 * once it is.
 */
export async function startLogin(envId: string, accountId: string) {
  listen();
  const key = keyOf(envId, accountId);
  const before = logins.get(key);
  if (before?.flow && before.phase !== "failed") void api.providerLoginCancel(envId, before.flow.loginId);
  const started: Login = { phase: "opening", flow: null, error: null, sending: false };
  putLogin(key, started);
  // Given up on, or started again, while it was opening: the machine still started this one.
  const stale = () => logins.get(key) !== started;
  try {
    const flow =
      accountId === NEW_ACCOUNT
        ? await api.addProviderAccount(envId, "claude")
        : await api.providerLoginStart(envId, "claude", accountId === OWN_ACCOUNT ? undefined : accountId);
    if (stale()) void api.providerLoginCancel(envId, flow.loginId);
    else putLogin(key, { ...started, phase: "waiting", flow });
  } catch (reason) {
    if (!stale()) putLogin(key, { ...started, phase: "failed", error: reason instanceof Error ? reason.message : String(reason) });
  }
}

/** Gives the sign-in up, its dialog with it; one still opening is cancelled once the machine answers. */
export async function cancelLogin(envId: string, accountId: string) {
  const login = logins.get(keyOf(envId, accountId));
  putLogin(keyOf(envId, accountId), null);
  if (login?.flow && login.phase !== "failed") await api.providerLoginCancel(envId, login.flow.loginId);
}

/** Hands the sign-in the code its page showed; its end arrives as the event. */
export async function sendCode(envId: string, accountId: string, code: string) {
  const key = keyOf(envId, accountId);
  const login = logins.get(key);
  if (!login?.flow) return;
  putLogin(key, { ...login, sending: true });
  try {
    await api.providerLoginCode(envId, login.flow.loginId, code);
  } catch (reason) {
    putLogin(key, { ...login, sending: false });
    throw reason;
  }
}

export function useLogin(envId: string, accountId: string): Login | null {
  return useSyncExternalStore(subscribeLogins, () => logins.get(keyOf(envId, accountId)) ?? null);
}

/** The sign-ins under way on machine `envId`, by account id; each has its dialog up. */
export function useLogins(envId: string): [string, Login][] {
  const all = useSyncExternalStore(subscribeLogins, () => loginList);
  const prefix = `${envId}\n`;
  return all.filter(([key]) => key.startsWith(prefix)).map(([key, login]) => [key.slice(prefix.length), login]);
}
