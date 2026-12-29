import { onMachine } from "../lib/browser/machines";
import { sameUrlKey } from "../lib/browser/suggest";
import { browserHost, openUrl } from "../lib/host";
import { aliasOf, envOfPage } from "./browserMachines";
import { linksGoOut } from "./browserPrefs";
import { openBrowser, usePages } from "./browserPages";
import { openTab, stripOf, useTabs, type TabSide } from "./tabs";

/** The tab that has that very address open, on either side. A machine's `localhost` is open under the name it has here. */
function tabAt(workspaceId: string, url: string, envId: string) {
  const pages = usePages.getState();
  const strips = useTabs.getState();
  const key = sameUrlKey(onMachine(url, aliasOf(envId) ?? null));
  return (["middle", "right"] as const)
    .flatMap((side) => stripOf(strips, workspaceId, side).tabs)
    .find((tab) => tab.kind === "browser" && !tab.private && pages[tab.pageId] && sameUrlKey(pages[tab.pageId]!.url) === key);
}

/**
 * Opens an address of the web in the window's browser, or goes to the tab that has it open; or in the default browser, if the person chose that.
 * `envId`: the machine that said it, whose `localhost` it means: another's is only reached from here. Without Electron there are no pages, and it goes out.
 */
export function openPage(workspaceId: string, url: string, side: TabSide = "right", envId?: string) {
  const from = envOfPage(workspaceId, envId);
  const elsewhere = onMachine(url, aliasOf(from) ?? null) !== url;
  if (!browserHost() || (linksGoOut() && !elsewhere)) return void openUrl(url).catch(() => {});
  const open = tabAt(workspaceId, url, from);
  if (open) openTab(workspaceId, open, side);
  else openBrowser(workspaceId, { url, side, envId });
}
