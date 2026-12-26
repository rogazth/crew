import type { BrowserWindow } from "electron";
import { hostLabel } from "../../src/lib/browser/url";
import { cleanTitle } from "../../src/lib/terminalText";

/** What of a long host is said: its end is whose it is, and `bank.com.signin.evil.io` is not the bank's. */
const LONGEST = 48;

/** A window that a page opened has no address bar: its title says whose it is before what the page calls itself. */
export function popupTitle(url: string, title: string): string {
  const at = URL.canParse(url) ? new URL(url) : null;
  const host = at?.host ? hostLabel(at) : "";
  const said = cleanTitle(title);
  if (!host) return said;
  const short = host.length > LONGEST ? `…${host.slice(-LONGEST)}` : host;
  return said && said !== host ? `${short}: ${said}` : short;
}

/** Keeps the address in a popup's title, wherever it goes. */
export function nameWindow(win: BrowserWindow): void {
  const page = win.webContents;
  const say = () => void (win.isDestroyed() || win.setTitle(popupTitle(page.getURL(), page.getTitle())));
  win.on("page-title-updated", (event) => {
    event.preventDefault();
    say();
  });
  page.on("did-navigate", say);
  say();
}
