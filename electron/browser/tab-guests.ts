/**
 * Which guest shows which tab. Main registers guests by webContents id, and
 * only the window knows the tab each one belongs to, so the window tells it
 * on every attach. A tab revived after going cold gets a new guest, and the
 * next call finds that one.
 */

import type { WebContents } from "electron";
import { CHANNELS, type CloseTabAnswer, type CloseTabRequest, type MountRequest } from "../../src/lib/browser/bridge";
import type { Place } from "../../src/lib/browser/site";
import type { Driver, PageRef } from "./agent-tools";
import { cdpPage, holdFiles, releasePage, type TabRules } from "./cdp-page";
import { presses } from "./user-press";

/** A cold tab, or one in a workspace this window has not opened, gets this long to come up. */
export const MOUNT_TIMEOUT_MS = 15_000;
/** The window closes a tab at once; past this it has not heard, or cannot. */
export const CLOSE_TIMEOUT_MS = 5000;
export const CRASHED = (tab: string) => `The page in ${tab} crashed. It works again once it is reloaded in Crew.`;

let closeIds = 0;
const closing = new Map<number, (outcome: CloseTabAnswer["outcome"]) => void>();

/** The window's answer to a close request. The caller has checked it came from the app's window. */
export function answerClose(value: unknown): void {
  const answer = value as Partial<CloseTabAnswer> | null;
  if (typeof answer?.id !== "number" || (answer.outcome !== "closed" && answer.outcome !== "gone")) return;
  const resolve = closing.get(answer.id);
  closing.delete(answer.id);
  resolve?.(answer.outcome);
}

/** Asks the window to close `tab` through its own close path: order, saved stack and the daemon's notice as for the person. */
function closeTab(tab: string, ref: PageRef | undefined): Promise<CloseTabAnswer["outcome"]> {
  const host = window;
  if (!host || host.isDestroyed()) return Promise.reject(new Error("Open Crew's window to use the browser."));
  const id = ++closeIds;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      closing.delete(id);
      reject(new Error(`The window did not close ${tab} within ${CLOSE_TIMEOUT_MS / 1000} s; try again.`));
    }, CLOSE_TIMEOUT_MS);
    closing.set(id, (outcome) => {
      clearTimeout(timer);
      resolve(outcome);
    });
    const request: CloseTabRequest = { id, tab, context: ref?.context || null };
    host.send(CHANNELS.closeTab, request);
  });
}

const tabGuests = new Map<string, WebContents>();
const waiters = new Map<string, Set<(guest: WebContents) => void>>();
/** Guests already watched for going away. The window reports a guest on every attach, and one listener covers them all. */
const watched = new WeakSet<WebContents>();
/** The window that shows the tabs; a mount request goes to it. */
let window: WebContents | null = null;

export function setTabWindow(host: WebContents): void {
  window = host;
}

/** The window says `guest` is `tab`'s page. The caller has checked the window owns it. */
export function bindTab(tab: string, guest: WebContents): void {
  tabGuests.set(tab, guest);
  if (!watched.has(guest)) {
    watched.add(guest);
    guest.once("destroyed", () => {
      for (const [bound, page] of tabGuests) if (page === guest) tabGuests.delete(bound);
    });
  }
  const waiting = waiters.get(tab);
  waiters.delete(tab);
  for (const resolve of waiting ?? []) resolve(guest);
}

function liveGuest(tab: string): WebContents | null {
  const guest = tabGuests.get(tab);
  return guest && !guest.isDestroyed() ? guest : null;
}

/** The machine of the agent that opens a tab, as `gateCall` wrote it. */
const HERE = "local";

export const guestOf = (tab: string): WebContents | null => liveGuest(tab);

/** The tab's guest, asking the window to mount it when there is none. */
async function guestFor(tab: string, ref: PageRef | undefined, open: boolean): Promise<WebContents> {
  const live = liveGuest(tab);
  // Every command to a crashed page would wait out its whole timeout.
  if (live?.isCrashed()) throw new Error(CRASHED(tab));
  if (live) return live;
  const host = window;
  if (!host || host.isDestroyed()) throw new Error("Open Crew's window to use the browser.");
  if (!ref) throw new Error(`Tab ${tab} is not open.`);
  const arrived = new Promise<WebContents>((resolve, reject) => {
    const done = (guest: WebContents) => {
      clearTimeout(timer);
      resolve(guest);
    };
    const timer = setTimeout(() => {
      waiters.get(tab)?.delete(done);
      reject(new Error(`Tab ${tab} did not come up within ${MOUNT_TIMEOUT_MS / 1000} s; try again.`));
    }, MOUNT_TIMEOUT_MS);
    let set = waiters.get(tab);
    if (!set) waiters.set(tab, (set = new Set()));
    set.add(done);
  });
  const request: MountRequest = { tab, context: ref.context, url: ref.url, title: ref.title, machine: ref.machine ?? HERE, open };
  host.send(CHANNELS.mount, request);
  return arrived;
}

export function tabDriver(): Driver {
  return {
    page: async (tab, ref) => cdpPage(await guestFor(tab, ref, false), rulesOf(tab)),
    open: async (tab, ref) => {
      const guest = await guestFor(tab, ref, true);
      // One the person asked for is theirs from the start.
      if (held.has(tab)) agentsOwn.add(tab);
      return cdpPage(guest, rulesOf(tab));
    },
    close: closeTab,
    isMac: process.platform === "darwin",
    now: Date.now,
  };
}

/** The tabs an agent leases right now, as the daemons last said. */
let held: ReadonlySet<string> = new Set();

/** Those the person is kept out of: a session has them, and control. */
let locked: ReadonlySet<string> = new Set();
/** Those the person took from the session that has them. */
let taken: ReadonlySet<string> = new Set();
/** Tabs an agent opened and only agents have used. The person's once they take control, or no agent holds it. */
const agentsOwn = new Set<string>();

function rulesOf(tab: string): TabRules {
  return { isLocked: () => locked.has(tab), agentsOwn: () => agentsOwn.has(tab) && usedAt(tab) === 0, isTaken: () => taken.has(tab) };
}

/** The tab's page as it is, by main's own sight. Null while it is not loaded. */
export function pageNow(tab: string): (Place & { title: string }) | null {
  const guest = liveGuest(tab);
  return guest ? { url: guest.mainFrame.url, origin: guest.mainFrame.origin, title: guest.getTitle() } : null;
}

/** When the person last pressed or typed in the tab's page; zero for never. */
export function usedAt(tab: string): number {
  const guest = liveGuest(tab);
  return guest ? presses.usedAt(guest) : 0;
}

/** Whether the person is kept out of the page now. What they type is not for it, wherever the keyboard is. */
export function isLocked(guest: WebContents): boolean {
  const tab = tabOfGuest(guest);
  return tab !== null && locked.has(tab);
}

/** Whether an agent holds the tab. */
export function isHeld(tab: string): boolean {
  return held.has(tab);
}

/** Whether an agent drives the page, so what the page asks is answered by the agent's rules and not the person. One that only reads it does not. */
export const agentDrives = isLocked;

/** The tab a guest shows, or null for one no agent has reached. */
export function tabOfGuest(guest: WebContents): string | null {
  for (const [tab, page] of tabGuests) if (page === guest) return tab;
  return null;
}

/**
 * Tabs that lost their lease let go of the debugger; the rest keep theirs.
 * Returns the tabs let go. `inControl` are the leased ones the person took
 * control of, and `kept` those they are kept out of.
 */
export function releaseUnleased(leased: ReadonlySet<string>, inControl: ReadonlySet<string> = new Set(), kept: ReadonlySet<string> = new Set()): string[] {
  for (const tab of agentsOwn) if (inControl.has(tab) || (held.has(tab) && !leased.has(tab))) agentsOwn.delete(tab);
  held = leased;
  for (const [tab, guest] of tabGuests) if (locked.has(tab) !== kept.has(tab)) holdFiles(guest, kept.has(tab));
  locked = kept;
  taken = inControl;
  const released: string[] = [];
  for (const [tab, guest] of tabGuests) {
    if (leased.has(tab)) continue;
    releasePage(guest);
    released.push(tab);
  }
  return released;
}

/** Whether a tab has a live guest on this Mac. */
export function hasGuest(tab: string): boolean {
  return liveGuest(tab) !== null;
}

presses.isAgents = isLocked;
