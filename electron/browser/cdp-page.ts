import type { WebContents } from "electron";
import { CHANNELS, type AgentDoing, type AgentInput } from "../../src/lib/browser/bridge";
import { UNSAVED, type Page } from "./agent-tools";
import { keepFor } from "./given-files";
import type { Place } from "../../src/lib/browser/site";
import type { May } from "./document";
import { apart } from "./frames";
import { covered } from "./images";
import { presses } from "./user-press";

/** Bounded, so a chatty page driven for an hour costs the same as one driven for a minute. */
const LOG_CAP = 500;
/**
 * Past this a command is taken as stuck. Some never answer on a guest that
 * is not being drawn, and the tab's next call would wait behind it forever.
 */
const COMMAND_MS = 15_000;
const CAPTURE_MS = 5000;
/** A page on its way somewhere has this long to get there before it is pressed. */
const RESTS_MS = 10_000;
/** A page let go starts the load it was left for at once; past this it isn't coming. */
const LEAVE_MS = 1000;
/** Of a dialog's text, what an error repeats. */
const DIALOG_TEXT = 200;

export const PAGE_CRASHED = "The page crashed. It works again once it is reloaded in Crew.";

/** What may be done to a tab, asked each time: control and leases change while it is driven. */
export type TabRules = {
  /** An agent has it to itself. While it only reads it, or the person took it, what the page asks is the person's to answer. */
  isLocked: () => boolean;
  /** An agent opened it and only agents have used it: nothing typed there is the person's. */
  agentsOwn: () => boolean;
  /** The person took it from the agent that has it: what happens meanwhile is not written down for the agent. */
  isTaken: () => boolean;
};

const PERSONS: TabRules = { isLocked: () => true, agentsOwn: () => false, isTaken: () => false };

/** `of`: the document it is for, or for a line of the console the frame that said it. */
type Request = { method: string; url: string; type: string; of: Place; status?: number; failed?: string };
type Line = { said: string; of: Place };

type Session = {
  page: Page;
  console: Line[];
  requests: Map<string, Request>;
  droppedConsole: number;
  droppedRequests: number;
  /** Commands waiting on the page, each failed at once by what stops it answering. */
  waiting: Set<(error: Error) => void>;
  /** What a dialog left for the person says, while it is open: no command gets past it. */
  dialog: Error | null;
  /** The page was asked to leave and has unsaved work, so it stayed. Kept until a call says so. */
  stayed: boolean;
  /** The page was asked to leave, and Crew let it go. */
  left: boolean;
  /** What the page did besides, that no call has told yet. */
  notes: string[];
  /** Where it is going, while that waits for the person's leave, and who waits to hear of it. */
  heldTo: string | null;
  onHeld: Set<() => void>;
  /** Takes the session's listeners off the debugger. */
  unhook: () => void;
};

const sessions = new WeakMap<WebContents, Session>();

function push<T>(list: T[], item: T): boolean {
  list.push(item);
  if (list.length <= LOG_CAP) return false;
  list.shift();
  return true;
}

/**
 * One line of the page's console, as Electron reports it to every app the way
 * Chrome does. Not through the debugger: with Runtime enabled, Chrome
 * serializes each console argument for it, and bot checks log an object with a
 * getter to catch exactly that.
 */
function onConsole(session: Session, details: Logged): void {
  const level = details.level === "info" ? "log" : details.level;
  const where = details.sourceId ? ` (${details.sourceId}:${details.lineNumber})` : "";
  if (push(session.console, { said: `[${level}] ${details.message}${where}`, of: frameOf(details) })) session.droppedConsole += 1;
}

type Logged = { level: string; message: string; sourceId: string; lineNumber: number; frame?: { url: string; origin: string } | null };
function frameOf({ frame }: Logged): Place {
  try {
    return { url: frame?.url ?? "", origin: frame?.origin ?? "null" };
  } catch {
    // It is gone, and nobody can say whose it was.
    return { url: "", origin: "null" };
  }
}

function onMessage(session: Session, method: string, params: Record<string, unknown>): void {
  switch (method) {
    case "Network.requestWillBeSent": {
      const request = params.request as { method?: string; url?: string } | undefined;
      session.requests.set(String(params.requestId), {
        method: request?.method ?? "GET",
        url: request?.url ?? "",
        type: String(params.type ?? ""),
        of: { url: String(params.documentURL ?? ""), origin: "null" },
      });
      if (session.requests.size > LOG_CAP) {
        const oldest = session.requests.keys().next().value;
        if (oldest !== undefined) session.requests.delete(oldest);
        session.droppedRequests += 1;
      }
      break;
    }
    case "Network.responseReceived": {
      const known = session.requests.get(String(params.requestId));
      const response = params.response as { status?: number } | undefined;
      if (known && response?.status !== undefined) known.status = response.status;
      break;
    }
    case "Network.loadingFailed": {
      const known = session.requests.get(String(params.requestId));
      if (known) known.failed = params.canceled ? "canceled" : String(params.errorText ?? "failed");
      break;
    }
  }
}

function networkLines(session: Session, may: May): string[] {
  const lines = [...session.requests.values()].filter(({ of }) => may(of)).map((r) => {
    const outcome = r.failed ? `failed: ${r.failed}` : r.status !== undefined ? String(r.status) : "pending";
    return `${r.method} ${outcome} ${r.url}${r.type ? ` (${r.type})` : ""}`;
  });
  if (session.droppedRequests > 0) lines.unshift(`… ${session.droppedRequests} older requests dropped.`);
  return lines;
}

/**
 * The guest as the tools drive it, with the debugger attached. Attaching
 * starts the console and network buffers, so what they hold is what happened
 * since an agent first touched the tab.
 */
export function cdpPage(guest: WebContents, rules: TabRules = PERSONS): Page {
  const existing = sessions.get(guest);
  if (existing && guest.debugger.isAttached()) return existing.page;

  if (!guest.debugger.isAttached()) {
    try {
      guest.debugger.attach("1.3");
    } catch (error) {
      if (guest.isDevToolsOpened()) throw new Error("Close DevTools on this tab, then try again.");
      throw new Error(`Could not attach to the tab: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  // Drawn while an agent has it, also with its tab out of sight or the window covered: else it takes no picture and its scripts run late.
  guest.setBackgroundThrottling(false);
  const checkDialog = () => {
    if (session.dialog) throw session.dialog;
  };
  const page: Page = {
    id: guest.id,
    send: <T>(method: string, params?: Record<string, unknown>, timeoutMs = COMMAND_MS) =>
      new Promise<T>((resolve, reject) => {
        if (guest.isCrashed()) return reject(new Error(PAGE_CRASHED));
        if (session.dialog) return reject(session.dialog);
        if (params?.userGesture === true) presses.note(guest);
        const fail = (error: Error) => {
          clearTimeout(timer);
          session.waiting.delete(fail);
          reject(error);
        };
        const timer = setTimeout(() => fail(new Error(`${method} timed out`)), timeoutMs);
        session.waiting.add(fail);
        (guest.debugger.sendCommand(method, params) as Promise<T>).then(
          (value) => {
            clearTimeout(timer);
            session.waiting.delete(fail);
            resolve(value);
          },
          (error: unknown) => fail(error instanceof Error ? error : new Error(String(error))),
        );
      }),
    capture: async () => {
      const image = await Promise.race([
        guest.capturePage(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), CAPTURE_MS)),
      ]);
      return image && !image.isEmpty() ? image.toPNG().toString("base64") : null;
    },
    // `getURL` is where it is going, from the moment it is sent there.
    at: () => (guest.isDestroyed() ? { url: "", origin: "null" } : { url: guest.mainFrame.url, origin: guest.mainFrame.origin }),
    url: () => guest.getURL(),
    title: () => guest.getTitle(),
    loadURL: async (url) => {
      checkDialog();
      presses.note(guest);
      session.left = false;
      const leaving = watchLoad(guest);
      let held = () => {};
      try {
        // One that is sent on to a site that needs the person's leave waits for them, and nobody waits for it.
        await Promise.race([guest.loadURL(url), new Promise<void>((resolve) => session.onHeld.add((held = resolve)))]);
      } catch (error) {
        // The load that waited on the page's "leave?" is dropped, and another takes its place once it goes.
        if (!session.left || !(await leaving.landed())) throw leaving.failure() ?? error;
      } finally {
        leaving.stop();
        session.onHeld.delete(held);
      }
    },
    back: () => {
      checkDialog();
      if (!guest.navigationHistory.canGoBack()) return false;
      guest.navigationHistory.goBack();
      return true;
    },
    forward: () => {
      checkDialog();
      if (!guest.navigationHistory.canGoForward()) return false;
      guest.navigationHistory.goForward();
      return true;
    },
    reload: () => {
      checkDialog();
      guest.reload();
    },
    takeStayed: () => {
      const { stayed } = session;
      session.stayed = false;
      return stayed;
    },
    waitForLoad: (timeoutMs) =>
      new Promise<void>((resolve) => {
        if (!guest.isLoading() || session.heldTo) return resolve();
        const done = () => {
          clearTimeout(timer);
          guest.off("did-stop-loading", done);
          session.onHeld.delete(done);
          resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        guest.on("did-stop-loading", done);
        session.onHeld.add(done);
      }),
    heldTo: () => session.heldTo,
    rests: async () => {
      if (guest.isLoadingMainFrame()) await page.waitForLoad(RESTS_MS);
      if (guest.isLoadingMainFrame() && !session.heldTo) throw new Error("The page is still loading. Try again once it is there.");
    },
    apart: (may, work) => apart(guest, may, work),
    covered: (may, full, take) => covered(page, may, full, take),
    navigates: (ms) =>
      new Promise<boolean>((resolve) => {
        if (guest.isLoadingMainFrame()) return resolve(true);
        const seen = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
          if (!details.isMainFrame || details.isSameDocument) return;
          finish(true);
        };
        const finish = (started: boolean) => {
          clearTimeout(timer);
          guest.off("did-start-navigation", seen);
          resolve(started);
        };
        const timer = setTimeout(() => finish(false), ms);
        guest.on("did-start-navigation", seen);
      }),
    consoleLog: (may) => {
      const lines = session.console.filter(({ of }) => may(of)).map(({ said }) => said);
      if (session.droppedConsole > 0) lines.unshift(`… ${session.droppedConsole} older messages dropped.`);
      return lines;
    },
    networkLog: (may) => networkLines(session, may),
    attach: async (objectId, files) => {
      await page.send("DOM.setFileInputFiles", { objectId, files: await keepFor(guest, files) });
    },
    takeNotes: () => session.notes.splice(0),
    aim: (at, press) => {
      const host = guest.hostWebContents;
      const input: AgentInput = { webContentsId: guest.id, at, press };
      if (host && !host.isDestroyed()) host.send(CHANNELS.agentInput, input);
    },
    tells: (does, what) => {
      if (guest.isDestroyed()) return;
      const host = guest.hostWebContents;
      const doing: AgentDoing = { webContentsId: guest.id, does, what };
      if (host && !host.isDestroyed()) host.send(CHANNELS.agentDoing, doing);
    },
  };
  const session: Session = {
    page,
    console: [],
    requests: new Map(),
    droppedConsole: 0,
    droppedRequests: 0,
    waiting: new Set(),
    dialog: null,
    stayed: false,
    left: false,
    notes: [],
    heldTo: null,
    onHeld: new Set(),
    unhook: () => {},
  };
  const failWaiting = (error: Error) => {
    for (const fail of [...session.waiting]) fail(error);
  };
  sessions.set(guest, session);
  const message = (_event: unknown, method: string, params: unknown) => {
    if (sessions.get(guest) !== session) return;
    if (method === "Page.javascriptDialogOpening") return dialogOpened(guest, session, rules, params as Dialog, failWaiting);
    if (method === "Page.javascriptDialogClosed") {
      session.dialog = null;
      return;
    }
    if (method === "Page.fileChooserOpened") return void session.notes.push(ASKS_FILE);
    if (method === "Network.requestWillBeSent" && rules.isTaken()) return;
    onMessage(session, method, params as Record<string, unknown>);
  };
  const gone = () => {
    session.dialog = null;
    failWaiting(new Error(PAGE_CRASHED));
  };
  const detached = () => {
    if (sessions.get(guest) === session) sessions.delete(guest);
    session.unhook();
  };
  const logged = (details: Logged) => {
    if (sessions.get(guest) === session && !rules.isTaken()) onConsole(session, details);
  };
  session.unhook = () => {
    guest.debugger.off("message", message);
    guest.debugger.off("detach", detached);
    guest.off("console-message", logged);
    guest.off("render-process-gone", gone);
  };
  guest.debugger.on("message", message);
  guest.debugger.on("detach", detached);
  guest.on("console-message", logged);
  guest.on("render-process-gone", gone);
  // The network buffer needs these; each is cheap and only runs while an agent drives the tab.
  // Not Runtime: pages can tell when it is on (see onConsole). The console event already carries what Log would.
  for (const domain of ["Network", "Page"]) {
    void guest.debugger.sendCommand(`${domain}.enable`).catch(() => {});
  }
  holdFiles(guest, rules.isLocked());
  return page;
}

const ASKS_FILE = "The page asked for a file and Crew opened no dialog. Give it one with browser_act attach: the uid of its file field, and paths of files in your workspace.";

/** The page is going to a site that waits for the person's leave, or no longer is. */
export function setHeldTo(guest: WebContents, site: string | null): void {
  const session = sessions.get(guest);
  if (!session) return;
  session.heldTo = site;
  if (!site) return;
  for (const hear of session.onHeld) hear();
  session.onHeld.clear();
}

/** While an agent has a page to itself, a file field opens nothing on the person's screen. */
export function holdFiles(guest: WebContents, on: boolean): void {
  if (sessions.has(guest) && guest.debugger.isAttached()) void guest.debugger.sendCommand("Page.setInterceptFileChooserDialog", { enabled: on }).catch(() => {});
}

/** Tells the agent of a page something that came of what it did there, with its next answer. */
export function tellAgent(guest: WebContents, note: string): void {
  sessions.get(guest)?.notes.push(note);
}

type Dialog = { type?: string; message?: string; url?: string };

/**
 * A page that shows alert, confirm, prompt or "leave this page?" stops until
 * someone answers, and every command waits behind it. Unless an agent has the
 * page to itself it is the person's to answer: Electron shows it to them. Otherwise Crew
 * does: a notice is closed and a question is declined, never confirmed on the
 * person's behalf. A leave goes ahead only on an agent's own tab; on the
 * person's it would lose what they typed. What waited fails with what the
 * dialog said, so the agent knows.
 */
function dialogOpened(
  guest: WebContents,
  session: Session,
  rules: TabRules,
  dialog: Dialog,
  failWaiting: (error: Error) => void,
): void {
  const type = dialog.type ?? "alert";
  const text = (dialog.message ?? "").replace(/\s+/g, " ").trim();
  const said = text.length > DIALOG_TEXT ? `${text.slice(0, DIALOG_TEXT)}…` : text;
  const kind = type === "beforeunload" ? "a leave-page" : type === "alert" ? "an alert" : `a ${type}`;
  const shown = `${kind} dialog${said ? ` saying "${said}"` : ""}`;
  if (!rules.isLocked()) {
    // A leave is asked by guests.ts, not by the page, so no dialog is left open here.
    if (type === "beforeunload") return;
    session.dialog = new Error(`The page is showing ${shown}. The user has control of this tab, so it waits for their answer.`);
    return failWaiting(session.dialog);
  }
  const accept = type === "alert" || (type === "beforeunload" && rules.agentsOwn());
  if (type === "beforeunload") {
    session.left = accept;
    // A command that waited says it; when none did, the call that asked for the leave does.
    session.stayed = !accept && session.waiting.size === 0;
  }
  void (guest.debugger.sendCommand("Page.handleJavaScriptDialog", { accept }) as Promise<unknown>).catch(() => {});
  if (type === "beforeunload" && !accept) return failWaiting(new Error(UNSAVED));
  const answer = type === "alert" ? "Crew closed it" : accept ? "Crew let the page go" : "Crew declined it";
  failWaiting(new Error(`The page showed ${shown}, and ${answer}.`));
}

/** Follows the guest's main frame, for a load Electron stopped reporting on. */
function watchLoad(guest: WebContents): { landed: () => Promise<boolean>; failure: () => Error | null; stop: () => void } {
  let failure: Error | null = null;
  let started = false;
  let landed: boolean | null = null;
  let changed = () => {};
  const start = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    started = true;
    changed();
  };
  const navigated = () => {
    landed = true;
    changed();
  };
  // A page that can't be reached, or a download: the load ends with no page.
  const ended = () => {
    if (started) landed ??= false;
    changed();
  };
  const failed = (_event: unknown, _code: number, description: string, _url: string, isMainFrame: boolean) => {
    if (isMainFrame && started) failure = new Error(description);
  };
  guest.on("did-start-navigation", start);
  guest.on("did-fail-load", failed);
  guest.on("did-navigate", navigated);
  guest.on("did-stop-loading", ended);
  guest.once("destroyed", ended);
  return {
    /** Whether a page came up. Waits for as long as one is on its way; the caller has its own limit. */
    landed: () =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          if (!started) resolve(landed ?? false);
        }, LEAVE_MS);
        changed = () => {
          if (landed === null) return;
          clearTimeout(timer);
          resolve(landed);
        };
        changed();
      }),
    /** What Chromium said of the load that took over, when it failed. */
    failure: () => failure,
    stop: () => {
      guest.off("did-fail-load", failed);
      guest.off("did-start-navigation", start);
      guest.off("did-navigate", navigated);
      guest.off("did-stop-loading", ended);
      guest.off("destroyed", ended);
    },
  };
}

/** Whether an agent's commands reached the page and it is still attached to them. */
export function isAttached(guest: WebContents): boolean {
  return sessions.has(guest);
}

/** Nobody drives the tab any more: the debugger lets go, and its buffers with it. */
export function releasePage(guest: WebContents): void {
  const session = sessions.get(guest);
  if (!session) return;
  sessions.delete(guest);
  session.unhook();
  try {
    if (guest.isDestroyed()) return;
    guest.setBackgroundThrottling(true);
    if (guest.debugger.isAttached()) guest.debugger.detach();
  } catch {
    // Already gone with the guest.
  }
}
