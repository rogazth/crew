/**
 * The sign-ins Crew's window waits on: each opens in the person's default
 * browser and comes back to a listener of Crew's on its redirect URI
 * (sign-in-loopback.ts). That is a connector's, on Crew's own URI, or a
 * provider server's on another machine, on the port its CLI named there. The
 * window gets the URL caught and decides where it goes (src/lib/signInPage.ts).
 * Crew's window reloading or closing ends its sign-ins.
 */

import { app, BrowserWindow, ipcMain, type WebContents } from "electron";
import { CHANNELS, type SignInOutcome } from "../../src/lib/browser/bridge";
import { openExternal } from "../external";
import { signInRequest } from "./sign-in-flows";
import { LoopbackSignIns } from "./sign-in-loopback";

/** One per address a sign-in comes back to; an idle one holds no port. */
const listeners = new Map<string, LoopbackSignIns>();
/** The sign-ins in flight, by state. */
const running = new Map<string, { host: WebContents; listener: LoopbackSignIns }>();

function listenerFor(redirectUri: string): LoopbackSignIns {
  const address = new URL(redirectUri).host;
  let listener = listeners.get(address);
  if (!listener) {
    listener = new LoopbackSignIns({ redirectUri, open: openExternal });
    listeners.set(address, listener);
  }
  return listener;
}

/** Crew's window that asked, in front again: the person carries on there. */
function bringBack(host: WebContents): void {
  if (host.isDestroyed()) return;
  const window = BrowserWindow.fromWebContents(host);
  if (!window || window.isDestroyed()) return;
  // An e2e run has no window shown, and must not take the focus of whoever runs it.
  if (process.env.CREW_E2E === "1") return;
  app.focus({ steal: true });
  window.focus();
}

async function open(host: WebContents, raw: unknown): Promise<SignInOutcome> {
  const request = signInRequest(raw);
  // Only Crew's window starts a sign-in, never a page.
  if (!request || host.getType() !== "window") return { kind: "closed" };
  const { state } = request;
  const existing = running.get(state);
  // A second start of one state ends both: nothing could tell their redirects apart.
  if (existing) {
    existing.listener.abort(state);
    return { kind: "closed" };
  }
  const listener = listenerFor(request.redirectUri);
  running.set(state, { host, listener });
  const drop = () => listener.abort(state);
  const reload = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (details.isMainFrame && !details.isSameDocument) drop();
  };
  host.on("destroyed", drop);
  host.on("did-start-navigation", reload);
  try {
    const outcome = await listener.start(request);
    if (outcome.kind === "caught") bringBack(host);
    return outcome;
  } finally {
    running.delete(state);
    if (!host.isDestroyed()) {
      host.off("destroyed", drop);
      host.off("did-start-navigation", reload);
    }
  }
}

export function registerSignInIpc(): void {
  ipcMain.handle(CHANNELS.signIn, (event, request: unknown) => open(event.sender, request));
  ipcMain.handle(CHANNELS.signInAbort, (event, state: unknown) => {
    if (typeof state !== "string") return;
    const flow = running.get(state);
    if (flow && flow.host === event.sender) flow.listener.abort(state);
  });
}
