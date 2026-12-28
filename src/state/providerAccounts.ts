import { create } from "zustand";
import { PRETENDS } from "../lib/pretend";
import type { ProviderAccount, SignInWay } from "../lib/providerAccounts";

export type { ProviderAccount, SignInWay };

/** `code`: the provider showed one, to be brought back by hand. `key`: it is an API key that is asked for. */
export type ProviderFlow =
  | { stage: "opening" | "landing" }
  | {
      stage: "waiting";
      /** The page shows the person a code to bring back. */
      takesCode: boolean;
      /** The one its page asks for, or shows to be compared. */
      userCode: string | null;
    }
  | { stage: "code" | "key" | "failed"; problem: string | null };

/** What a sign in is for: a new account, by its provider, or one that signs in again. */
export type SignInFor = { provider: string; accountId?: string };
export const flowKeyOf = ({ provider, accountId }: SignInFor) => (accountId ? `account:${accountId}` : provider);

/** Null when it went well, or why it did not. */
export type Outcome = Promise<string | null>;

export type ProviderWays = {
  /** How a first account of it is signed in to. None: only by its own command. */
  waysOf: (provider: string) => readonly SignInWay[];
  signIn: (whose: SignInFor, way: SignInWay) => void;
  /** Puts its command on the window's own machine. */
  install: (provider: string) => Outcome;
  /** The person closed the page, or can't find it. */
  openAgain: (key: string) => void;
  /** They have a code, and bring it. */
  askCode: (key: string) => void;
  giveCode: (key: string, code: string) => void;
  giveKey: (key: string, value: string) => void;
  /** Gives it up, or lets go of why it failed. */
  leave: (key: string) => void;
  tryAgain: (key: string) => void;
  makeDefault: (account: ProviderAccount) => Outcome;
  signOut: (account: ProviderAccount) => Outcome;
  /** A workspace runs on it, or, taken off it, on the default. */
  setWorkspace: (account: ProviderAccount, workspaceId: string, on: boolean) => Outcome;
};

export type ProvidersLook = "accounts" | "none" | "missing";

type Providers = {
  /** They were read, and what is not there is not. */
  read: boolean;
  /** Of each provider, the default one first. */
  accounts: ProviderAccount[];
  flows: Record<string, ProviderFlow>;
  /** Those whose accounts are on their way to the machines. */
  sending: string[];
  /** By provider, the machines that are signed in to it. Null: all are. */
  on: Record<string, string[]> | null;
  /** Those installed since the window opened: a machine may not have said so yet. */
  installed: string[];
  /** Seen another way, only while the window is developed (features/settings/providers/ProvidersLook.tsx): the ones no machine would have. */
  look: { missing: string[] | null; show(look: ProvidersLook): void } | null;
  ways: ProviderWays | null;
};

export const useProviders = create<Providers>()(() => ({ read: false, accounts: [], flows: {}, sending: [], on: null, installed: [], look: null, ways: null }));

/** crewd keeps more than one account only for Claude. */
export const hasSeveral = (provider: string) => provider === "claude";

const source = PRETENDS ? import("./providerAccounts.pretend").then(({ begin }) => begin(useProviders)) : import("./providerAccounts.real").then(({ begin }) => begin(useProviders));

/** Reads them, and keeps them current while a page shows them. The answer ends it. */
export function watchProviders(): () => void {
  let left = false;
  let end: (() => void) | void;
  void source.then((watch) => {
    if (!left) end = watch?.();
  });
  return () => {
    left = true;
    end?.();
  };
}
