import { create } from "zustand";
import { keyOf, type Git } from "../lib/newWorkspace";
import { PRETENDS } from "../lib/pretend";
import type { GithubRepo, RepoInspected, RepoSource } from "../lib/protocol";

/** An account of the person's on a git, and its repositories: the same on every machine. */
export type GitAccount = { id: string; /** Null: a host of their own. */ git: Git | null; host: string; who: string; repos: GithubRepo[] };

/** What is being connected, and how far it is. */
export type Joining = { git: "GitHub"; code: string; opened: boolean } | { git: "GitLab" } | { git: "another"; host: string; stage: "looking" | "token" | "checking" };

/** How they are connected. Each answers whether it ended with an account. */
export type GitWays = {
  join: (git: "GitHub" | "GitLab") => Promise<boolean>;
  /** The person went to GitHub with the code. */
  opened: () => void;
  /** Whether it can be asked who they are. */
  look: (host: string) => Promise<boolean>;
  signIn: (host: string) => Promise<boolean>;
  leave: () => void;
  forget: (id: string) => void;
};

/** `ways`: null where there are none, and nothing of this is offered. */
export const useGits = create<{ accounts: GitAccount[]; joining: Joining | null; ways: GitWays | null }>()(() => ({ accounts: [], joining: null, ways: null }));

if (PRETENDS) void import("./gitAccounts.pretend").then(({ begin }) => begin(useGits));

/** The address of a repository of theirs: no program can go to it, so none is ever asked to. */
const OWN = /^account:\/\//i;
export const ownAddress = (host: string, fullName: string) => `account://${host}/${fullName}`;
export const isOwn = ({ url }: RepoSource): boolean => OWN.test(url ?? "");

/** What crewd says of any other. */
export const foundOwn = ({ url = "" }: RepoSource): RepoInspected => ({ name: url.split("/").at(-1)!, key: keyOf(url), origin: "cloned" });
