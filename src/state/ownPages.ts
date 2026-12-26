import { create } from "zustand";
import type { AgentBrowserTab } from "../lib/protocol";

/** A page an agent has open in its own browser, which runs in crewd and nobody sees. `envId`: the machine it is on. `chats`: those it is shown in. */
export type OwnPage = AgentBrowserTab & { envId: string; chats: readonly string[] };

/** All of them, by tab. Empty while agents may not use the browser (browserForAgents.ts). */
export const useOwnPages = create<Record<string, OwnPage>>()(() => ({}));
