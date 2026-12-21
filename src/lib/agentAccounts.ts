// The accounts each agent CLI signs in to, per machine: the CLI's own and the
// ones Crew added, each a config folder of its own. A workspace runs on the one
// it picked, or on the default. Only Claude Code has more than one for now.
// Signing in runs on the machine (`claude auth login` in the account's folder,
// and the other CLIs' own logins); the card it was asked from shows how it
// goes, and the window stays put.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import * as api from "./api";
import type { AgentAccount, ProviderLoginFlow } from "./protocol";
import { refreshProvider } from "../hooks/useProviderStatus";
import { openUrl } from "./host";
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
 * A sign-in for one account of one CLI: opening (asking the machine), waiting
 * on the browser, failed, or done a moment. Cancelled or dismissed on its card,
 * it is given up. CLIs with one account sign in to `OWN_ACCOUNT`.
 */
export type Login = {
  provider: string;
  /** The chat it was started from, whose card shows it; none from Settings. */
  sessionId?: string;
  phase: "opening" | "waiting" | "failed" | "done";
  flow: ProviderLoginFlow | null;
  error: string | null;
  /** A code pasted back (Claude's) is being checked; never longer than the machine takes to answer. */
  sending: boolean;
  /** The code last typed or sent, kept for its dialog opened again. */
  code: string;
  /** Why the CLI refused that code while it still waits for another. */
  codeError: string | null;
  /** Its page was opened here (by hand); kept with it, not with the card, so every card agrees. */
  opened: boolean;
  /** The dialog for Claude's code is up. */
  pasting: boolean;
};

const logins = new Map<string, Login>();
const loginKey = (envId: string, provider: string, accountId: string) => `${envId}\n${provider}\n${accountId}`;
const loginWatchers = new Set<() => void>();
let listening = false;

function putLogin(key: string, login: Login | null) {
  if (login) logins.set(key, login);
  else logins.delete(key);
  loginWatchers.forEach((watch) => watch());
}

function subscribeLogins(watch: () => void) {
  loginWatchers.add(watch);
  return () => {
    loginWatchers.delete(watch);
  };
}

/**
 * How long a card says it signed in: a chat's, while the chat starts again and
 * retires the card; a Settings card's, long enough to read beside its new account.
 */
const DONE_SHOWN_MS = { chat: 10_000, settings: 3_000 };

/** How long a code the machine took waits for the event saying how its sign-in ended, before it is taken as over. */
const CODE_ENDED_MS = 10_000;

/** How a sign-in ended, on the card that started it: signed in a moment, or why it failed. */
function listen() {
  if (listening) return;
  listening = true;
  api.onProviderLogin((event, envId) => {
    // Whoever it is signed in as now shows, even for a sign-in given up on here as it ended.
    if (event.phase !== "cancelled") {
      if (event.provider === "claude") void loadAccounts(envId, "claude", true);
      void refreshProvider(envId, event.provider);
    }
    const prefix = `${envId}\n`;
    const found = [...logins].find(([key, login]) => key.startsWith(prefix) && login.flow?.loginId === event.loginId);
    if (!found) return;
    const [key, login] = found;
    if (event.phase === "done" && key === loginKey(envId, "claude", NEW_ACCOUNT)) {
      // Its card gives way to the account's own.
      putLogin(key, null);
      toast("Account added");
    } else if (event.phase === "done") {
      const done: Login = { ...login, phase: "done" };
      putLogin(key, done);
      setTimeout(
        () => {
          if (logins.get(key) === done) putLogin(key, null);
        },
        login.sessionId ? DONE_SHOWN_MS.chat : DONE_SHOWN_MS.settings,
      );
    } else if (event.phase === "failed") {
      putLogin(key, { ...login, phase: "failed", error: event.error ?? "Sign-in failed", sending: false, pasting: false });
    } else putLogin(key, null);
  });
}

/** The CLIs whose login the machine runs with no terminal; OpenCode's asks which service, in one. */
export const signsInHere = (provider: string) => ["claude", "codex", "grok"].includes(provider);

/** Where the sign-in a chat's card started is kept: the chat's own, whatever account it turns out to be. */
export const chatLogin = (sessionId: string) => `chat:${sessionId}`;

/**
 * Starts signing account `accountId` of `provider` in on machine `envId`, its
 * card following it (`useSignIn`). The CLI opens the browser where it can; where it cannot (Codex's
 * device code), the page opens here. `NEW_ACCOUNT` signs a new Claude account
 * in, added once it is. With `sessionId`, the chat's card shows it instead
 * (under `chatLogin`), the machine picks the chat's account, and the chat goes
 * on once it is done.
 */
export async function startLogin(envId: string, accountId: string, provider = "claude", sessionId?: string) {
  listen();
  const key = loginKey(envId, provider, accountId);
  const before = logins.get(key);
  if (before?.flow && before.phase !== "failed") void api.providerLoginCancel(envId, before.flow.loginId);
  const started: Login = {
    provider,
    ...(sessionId && { sessionId }),
    phase: "opening",
    flow: null,
    error: null,
    sending: false,
    code: "",
    codeError: null,
    opened: false,
    pasting: false,
  };
  putLogin(key, started);
  // Given up on, or started again, while it was opening: the machine still started this one.
  const stale = () => logins.get(key) !== started;
  try {
    const flow =
      accountId === NEW_ACCOUNT
        ? await api.addProviderAccount(envId, provider)
        : await api.providerLoginStart(envId, provider, accountId === OWN_ACCOUNT || sessionId ? undefined : accountId, sessionId);
    if (stale()) void api.providerLoginCancel(envId, flow.loginId);
    else {
      putLogin(key, { ...started, phase: "waiting", flow });
      if (!flow.opensPage) void openUrl(flow.verificationUrl).catch(() => {});
    }
  } catch (reason) {
    if (!stale()) putLogin(key, { ...started, phase: "failed", error: reason instanceof Error ? reason.message : String(reason) });
  }
}

/** Gives the sign-in up, its dialog with it; one still opening is cancelled once the machine answers. */
export async function cancelLogin(envId: string, accountId: string, provider = "claude") {
  const key = loginKey(envId, provider, accountId);
  const login = logins.get(key);
  putLogin(key, null);
  if (login?.flow && login.phase !== "failed") await api.providerLoginCancel(envId, login.flow.loginId);
}

/** Changes the sign-in `key` holds, if it is still flow `loginId`'s and waiting. */
function update(key: string, loginId: string, change: (login: Login) => Partial<Login>) {
  const login = logins.get(key);
  if (login?.flow?.loginId === loginId && login.phase === "waiting") putLogin(key, { ...login, ...change(login) });
}

/**
 * Hands Claude's sign-in the code its page showed. The machine answers once
 * the CLI took it (its end then arrives as the event) or refused it and asks
 * for another, which its dialog then says, ready for the next.
 */
export async function sendCode(envId: string, accountId: string, code: string) {
  const key = loginKey(envId, "claude", accountId);
  const login = logins.get(key);
  if (!login?.flow || login.phase !== "waiting" || login.sending) return;
  const { loginId } = login.flow;
  putLogin(key, { ...login, sending: true, code, codeError: null });
  try {
    await api.providerLoginCode(envId, loginId, code);
  } catch (reason) {
    update(key, loginId, () => ({ sending: false, codeError: reason instanceof Error ? reason.message : String(reason) }));
    return;
  }
  // The CLI ended: its event says how. Should it not come (the machine dropped
  // meanwhile), the sign-in is over all the same, not left checking.
  setTimeout(() => update(key, loginId, () => ({ phase: "failed", error: "That sign-in is over", sending: false, pasting: false })), CODE_ENDED_MS);
}

/** Keeps what is typed in the code's dialog with the sign-in, for the dialog opened again. */
export function typeCode(envId: string, accountId: string, code: string) {
  const key = loginKey(envId, "claude", accountId);
  const loginId = logins.get(key)?.flow?.loginId;
  if (loginId) update(key, loginId, () => ({ code }));
}

/**
 * Opens sign-in `accountId`'s page here again; Claude's ends on a code to
 * paste back, whose dialog comes up with it.
 */
export function openLoginPage(envId: string, accountId: string, provider = "claude") {
  const key = loginKey(envId, provider, accountId);
  const flow = logins.get(key)?.flow;
  if (!flow) return;
  update(key, flow.loginId, () => ({ opened: true, ...(flow.takesCode && { pasting: true }) }));
  return openUrl(flow.verificationUrl);
}

/** Closes the code's dialog; the sign-in still waits, and a code being checked still comes back to it. */
export function closePaste(envId: string, accountId: string, provider = "claude") {
  const key = loginKey(envId, provider, accountId);
  const loginId = logins.get(key)?.flow?.loginId;
  if (loginId) update(key, loginId, () => ({ pasting: false }));
}

/** The sign-in account `accountId` of `provider` runs on machine `envId`, if any. */
export const currentLogin = (envId: string, accountId: string, provider = "claude"): Login | null =>
  logins.get(loginKey(envId, provider, accountId)) ?? null;

export function useLogin(envId: string, accountId: string, provider = "claude"): Login | null {
  return useSyncExternalStore(subscribeLogins, () => currentLogin(envId, accountId, provider));
}
