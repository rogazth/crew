import { ipcMain, net } from "electron";
import { LINK_CHANNELS } from "../../src/lib/linkHost";
import { isAppWindow } from "../browser/guests";
import { openAt } from "./get";
import { linkReader } from "./reader";

/** Only the app's own windows ask: a page that could would be asking from this computer. */
export function registerLinkIpc() {
  const reader = linkReader({ resolve: async (host) => (await net.resolveHost(host)).endpoints.map(({ address }) => address), open: openAt });
  ipcMain.handle(LINK_CHANNELS.icon, (event, origin: unknown) => (isAppWindow(event.sender) && typeof origin === "string" ? reader.icon(origin) : undefined));
  ipcMain.handle(LINK_CHANNELS.page, (event, url: unknown) => (isAppWindow(event.sender) && typeof url === "string" ? reader.page(url) : undefined));
}
