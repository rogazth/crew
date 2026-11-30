import { useSyncExternalStore } from "react";
import * as api from "../../lib/api";
import { agentPages, handoffs, type AgentPage } from "../../lib/browser/agentPages";
import { client } from "../../lib/client";
import { getLinks, LOCAL, subscribeLinks } from "../../lib/client/registry";
import type { AgentBrowserTabs } from "../../lib/protocol";

let watching = false;

/** Started by the first reader and kept for the life of the window, like the leases. */
function watch() {
  if (watching) return;
  watching = true;
  const loadFrom = (env: string) =>
    void api
      .agentBrowserTabs(env)
      .then((list) => agentPages.set(list, env))
      .catch(() => {});
  client.on("agent-browser-tabs", (payload, env) => agentPages.set(payload as AgentBrowserTabs, env ?? LOCAL));
  // A daemon that drops takes its pages with it; one that comes back says again, from whatever number.
  const online = new Set(getLinks().filter((link) => link.status === "online").map((link) => link.id));
  subscribeLinks(() => {
    for (const link of getLinks()) {
      if (link.status === "online" && !online.has(link.id)) {
        online.add(link.id);
        agentPages.forget(link.id);
        loadFrom(link.id);
      } else if (link.status !== "online" && online.delete(link.id)) {
        agentPages.forget(link.id);
      }
    }
  });
  for (const env of new Set([LOCAL, ...online])) loadFrom(env);
}

const subscribe = (cb: () => void) => {
  watch();
  return agentPages.subscribe(cb);
};

/** Every page in the agents' own browsers, on every machine, most recently used first. */
export function useAgentPages(): readonly AgentPage[] {
  return useSyncExternalStore(subscribe, agentPages.all);
}

/** The page goes to the person's own browser, in front, signed in as the agent was. */
export async function showInMyBrowser(page: AgentPage): Promise<void> {
  handoffs.expect(page.url);
  await api.agentBrowserShow(page.tab, page.env);
}

export const closeAgentPage = (page: AgentPage) => api.agentBrowserClose(page.tab, page.env);

export const closeSessionPages = (sessionId: string, env: string) => api.agentBrowserCloseSession(sessionId, env);
