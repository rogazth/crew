import { create } from "zustand";
import type { AgentLeave } from "../lib/browser/bridge";
import { browserHost } from "../lib/host";

/**
 * An agent that waits for leave to use the person's browser. `envId`: the machine it is on. `by`: who asks, and hears the answer: main, which
 * keeps what the person allowed, or a crewd, whose session has not tried yet. `chats`: the one it is asked in, that of the session or of whoever is at the head of its line.
 */
export type AccessAsk = {
  id: string;
  by: "main" | "crewd";
  envId: string;
  sessionId: string;
  sessionName: string;
  workspaceId: string;
  /** The person's own page it wants, or the one it would open. */
  tab: string | null;
  title: string;
  url: string;
  /** What a yes is for, as it is written there. */
  site: string;
  /** `used`: it has leave for the site, and wants to act on a page the person is in or took back. */
  why: "site" | "used";
  /** The site is on this computer or its network, and the agent on another machine. */
  near: boolean;
  /** It brings its own sign-in to the site. */
  signsIn: boolean;
  createdAt: number;
  /** The chat its crewd says the person is in. */
  askedIn?: string | undefined;
  chats: readonly string[];
};
export type AccessAnswer = "allow" | "any" | "deny";

/** How one ended. `after`: the row of each chat that was its last then, under which it stays. */
export type AccessEnd = { ask: AccessAsk; said: AccessAnswer | "gone"; at: number; after: Record<string, string> };

type Access = {
  /** Those the person is asked for, the oldest first. */
  asks: readonly AccessAsk[];
  /** Those that ended since the window opened, by chat. */
  ends: Record<string, readonly AccessEnd[]>;
  /** What each session may use now, as main has it, and with it those it started. */
  leaves: Record<string, AgentLeave>;
  /** Why an answer did not get there, by request. */
  problems: Record<string, string>;
};

/** Empty while agents may not use the browser (browserForAgents.ts). */
export const useAccess = create<Access>()(() => ({ asks: [], ends: {}, leaves: {}, problems: {} }));

/** The person takes a session's leave back, before it runs out by itself: whatever it does in the browser stops. */
export const revokeAccess = (envId: string, sessionId: string) => void browserHost()?.revoke?.(envId, sessionId);
