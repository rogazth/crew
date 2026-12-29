import { envOfSession } from "../lib/client/registry";
import { browserHost } from "../lib/host";
import { routeLinks } from "../lib/links";
import { readBrowserPrefs } from "./browserPrefs";
import { activeTab, stripOf, useTabs } from "./tabs";
import { useWorkspaces } from "./workspaces";

/** Links open where the person chose (links.ts), where there are pages. */
export function startLinks() {
  if (browserHost()) readBrowserPrefs();
  routeLinks((url) => {
    const { activeId } = useWorkspaces.getState();
    if (!activeId || !browserHost()) return false;
    // It was pressed on the side the person is on: in a chat, its machine is the one that said it.
    const tab = activeTab(stripOf(useTabs.getState(), activeId));
    const envId = tab.kind === "session" ? envOfSession(tab.sessionId) : undefined;
    void import("./links").then(({ openPage }) => openPage(activeId, url, "right", envId));
    return true;
  });
}
