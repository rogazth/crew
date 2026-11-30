// A CLI's sign-in as the card that asked for it follows it (see
// surfaces/settings/LoginParts): its state, and what the card's buttons do.
import { useState } from "react";
import { cancelLogin, startLogin, useLogin, type Login } from "../lib/agentAccounts";
import { LOCAL } from "../lib/client/registry";
import { openUrl } from "../lib/host";
import type { ProviderLoginFlow } from "../lib/protocol";
import { errorText } from "../lib/remotes";
import { toast } from "../surfaces/settings/ui";

const fail = (reason: unknown) => toast(errorText(reason), "danger");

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
  // By login id: a new sign-in starts with its page not opened here, and no dialog.
  const [opened, setOpened] = useState<string | null>(null);
  const [pasting, setPasting] = useState<string | null>(null);
  const flow = login?.flow ?? null;
  return {
    envId,
    accountId,
    login,
    flow,
    waiting: login?.phase === "opening" || login?.phase === "waiting",
    unopened: envId !== LOCAL && flow?.opensPage !== false && opened !== flow?.loginId,
    pasting: flow !== null && pasting === flow.loginId,
    start: () => void startLogin(envId, accountId, provider, sessionId),
    cancel: () => void cancelLogin(envId, accountId, provider).catch(fail),
    openPage: () => {
      if (!flow) return;
      setOpened(flow.loginId);
      void openUrl(flow.verificationUrl).catch(fail);
      // Claude's page, opened by hand, ends on a code to paste back.
      if (flow.takesCode) setPasting(flow.loginId);
    },
    closePaste: () => setPasting(null),
  };
}

/** The line under the browser's wait: where the page is, or the code to enter there. */
export function waitingHint(signIn: SignIn, done: string): string {
  if (signIn.unopened) return "Open the sign-in page to continue.";
  if (signIn.flow?.userCode) return "Enter this code on the page if it asks.";
  return done;
}
