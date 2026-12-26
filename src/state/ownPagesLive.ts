import { client } from "../lib/client";
import { browserHost } from "../lib/host";
import type { AgentBrowserPreview, AgentBrowserTabs } from "../lib/protocol";
import { onKin, withChats } from "./chatsOf";
import { machineFeed } from "./machineFeed";
import { useOwnPages, type OwnPage } from "./ownPages";

/** How long a page the person asked for has to come. */
const COMING_MS = 60_000;
/** The addresses they asked for, until each comes: that one is gone to, where one an agent opens stays behind. */
const coming = new Map<string, number>();

/** Whether a page that just came is one the person asked for. It is asked once. */
export function wasAsked(url: string): boolean {
  const until = coming.get(url) ?? 0;
  coming.delete(url);
  return until > Date.now();
}

/** Moves an agent's page to the person's browser, signed in as it was there. */
export async function openOwnPage({ tab, url, envId }: OwnPage) {
  coming.set(url, Date.now() + COMING_MS);
  // It comes as an agent's would. Main lets it in for the press it saw.
  await browserHost()?.expect?.({ machine: envId, url });
  await client.request("agent_browser_show", { tab }, envId);
}

export const closeOwnPage = ({ tab, envId }: OwnPage) => client.request("agent_browser_close", { tab }, envId);

/** What a page looks like now, as an address to draw. */
export async function lookAtOwnPage({ tab, envId }: Pick<OwnPage, "tab" | "envId">) {
  const { data, mimeType, width, height } = await client.request<AgentBrowserPreview>("agent_browser_preview", { tab }, envId);
  return { src: `data:${mimeType};base64,${data}`, width, height };
}

export function startOwnPages() {
  machineFeed<AgentBrowserTabs>("agent-browser-tabs", "agent_browser_tabs", (byMachine) =>
    useOwnPages.setState(Object.fromEntries([...byMachine].flatMap(([envId, { tabs }]) => tabs.map((page) => [page.tab, withChats({ ...page, envId, chats: [] })]))), true),
  );
  onKin(() => {
    const pages = Object.entries(useOwnPages.getState());
    const now = pages.map(([tab, page]) => [tab, withChats(page)] as const);
    if (now.some(([, page], at) => page !== pages[at]![1])) useOwnPages.setState(Object.fromEntries(now), true);
  });
}
