// A CLI's sign-in as the card that asked for it follows it (see
// surfaces/settings/LoginParts): its state, and what the card's buttons do.
import { cancelLogin, closePaste, openLoginPage, startLogin, useLogin, type Login } from "../lib/agentAccounts";
import { LOCAL } from "../lib/client/registry";
import type { ProviderLoginFlow } from "../lib/protocol";
import { failureText } from "../lib/failure";
import { toast } from "../surfaces/settings/ui";

const fail = (reason: unknown) => toast(failureText(reason), "danger");

export type SignIn = {
  envId: string;
  accountId: string;
  login: Login | null;
  flow: ProviderLoginFlow | null;
  /** Opening or waiting on the browser. */
  waiting: boolean;
  /** No one opened the page where the user is: the CLI's own opener ran on another machine. */
  unopened: boolean;
  /** The dialog for Claude's code is up: its page was opened here. */
  pasting: boolean;
  start: () => void;
  cancel: () => void;
  openPage: () => void;
  closePaste: () => void;
};

/**
 * Account `accountId` of `provider` signing in on machine `envId`; with
 * `sessionId`, the chat it was started from (see `startLogin`).
 */
export function useSignIn(envId: string, accountId: string, provider: string, sessionId?: string): SignIn {
  const login = useLogin(envId, accountId, provider);
  // Kept with the sign-in: a new one starts with its page not opened here, and no dialog.
  const flow = login?.flow ?? null;
  return {
    envId,
    accountId,
    login,
    flow,
    waiting: login?.phase === "opening" || login?.phase === "waiting",
    unopened: envId !== LOCAL && flow?.opensPage !== false && !login?.opened,
    pasting: flow !== null && login?.pasting === true,
    start: () => void startLogin(envId, accountId, provider, sessionId),
    cancel: () => void cancelLogin(envId, accountId, provider).catch(fail),
    openPage: () => void openLoginPage(envId, accountId, provider)?.catch(fail),
    closePaste: () => closePaste(envId, accountId, provider),
  };
}

/** The line under the browser's wait: where the page is, or the code to enter there. */
export function waitingHint(signIn: SignIn, done: string): string {
  if (signIn.unopened) return "Open the sign-in page to continue.";
  if (signIn.flow?.userCode) return "Enter this code on the page if it asks.";
  return done;
}
