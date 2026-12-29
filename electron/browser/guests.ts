import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  session,
  shell,
  systemPreferences,
  webContents,
  webFrameMain,
  type ContextMenuParams,
  type HandlerDetails,
  type OnBeforeRequestListenerDetails,
  type MenuItemConstructorOptions,
  type PermissionRequest,
  type Session,
  type WebContents,
  type WebFrameMain,
  type WindowOpenHandlerResponse,
} from "electron";
import { resolveForward, type KeyboardLayout, type LiveCommand } from "../../src/lib/keymap";
import type { NavSnapshot } from "../../src/lib/browser/snapshot";
import {
  CHANNELS,
  isIncognitoPartition,
  partitionFor,
  type ClearRequest,
  type DialogAnswer,
  type DialogKind,
  type DialogRequest,
  type HeldBack,
  type OpenTabRequest,
} from "../../src/lib/browser/bridge";
import { aliasOfHost, isPlainLoopback, machineHeaders, onMachine } from "../../src/lib/browser/machines";
import { FILES_PARTITION } from "../../src/lib/browser/files";
import { certificateHost, parseCertificateExceptions } from "../../src/lib/browser/certificates";
import { noteGuestsChanged, startMemoryTrace } from "../memory-trace";
import {
  alwaysAllowed,
  decide,
  externalScheme,
  isNearPermission,
  originOf,
  parseSitePermissions,
  permissionKinds,
  verdict,
  type SiteDecision,
  type SitePermission,
  type SitePermissions,
  type Verdict,
} from "../../src/lib/browser/permissions";
import { openExternal } from "../external";
import { forgetHost, trackDownload } from "./downloads";
import { plainName, runsWhenOpened } from "./file-names";
import { followFile, serveFiles } from "./files";
import { firefoxUserAgent, isGoogleSignIn, outgoingHeaders } from "./identity";
import { arrived, heldForMain, isGoing, letGo } from "./leave";
import { LocalNetwork, Places, type Going, type Reach } from "./local-network";
import { ask, dropHost, dropPrompts, isAsking, type PromptTarget } from "./prompts";
import { relayBypassRules, startRelay, type RemoteRelay, type Upstream } from "./remote-proxy";
import {
  attachDecision,
  certificateBypass,
  createRateLimiter,
  hardenWebPreferences,
  navigationVerdict,
  popupVerdict,
  previewNavigationVerdict,
} from "./policy";
import { siteOf, type Place } from "../../src/lib/browser/site";
import { noteAsked, noteOver, noteSent, noteSignedIn } from "./images";
import { setHeldTo, tellAgent } from "./cdp-page";
import { nameWindow } from "./popup-title";
import { agentDrives, isHeld, isLocked, setTabWindow, tabOfGuest } from "./tab-guests";
import { PRESS_MS, presses } from "./user-press";

const IS_MAC = process.platform === "darwin";
/**
 * Next to the bundled main. esbuild emits both into electron-dist, and Node's
 * `__dirname` there is that directory. import.meta.url is empty in the cjs bundle.
 */
const GUEST_PRELOAD = path.join(__dirname, "guest-preload.cjs");
const WORKER_PRELOAD = path.join(__dirname, "worker-preload.cjs");
/** A login popup's: the sign-in disguise without the close guard, so it can still close itself. */
const POPUP_PRELOAD = path.join(__dirname, "popup-preload.cjs");
/** A snapshot handed over for restore waits this long for its webview to attach. */
const RESTORE_TTL_MS = 10_000;
/**
 * An incognito session is wiped this long after its last page goes, so a page
 * rebuilt after a crash, which drops its guest and attaches a new one, keeps
 * its sign-ins.
 */
const INCOGNITO_WIPE_MS = 1000;

/** Every attached guest, by webContents id, with the window that embeds it. */
const guests = new Map<number, { guest: WebContents; host: WebContents }>();
/** Every login popup, by webContents id: the window and the page that opened it, where its questions show. */
const popups = new Map<number, PromptTarget>();
const popupPages = new Map<number, WebContents>();
/** Those that were opened while an agent had their page. */
const agentPopups = new Set<number>();
/** Pages that hear nothing of the person's and send nothing, until another document is there (scripts.ts). */
const shut = new Set<number>();
/** Those of them whose old document is still the one that asks for things. */
const silent = new Set<number>();
/** Whose each frame is that there has been, by its own name for itself: the clipboard says it of a copy (clipboard-guard.ts). */
const frames = new Map<string, number>();
const FRAMES_KEPT = 5000;

/** What an agent's leave says of what a page does by itself (guard.ts). The person's pages ask nobody. */
type AgentRules = {
  /** The page goes on to an address: at once, or once the person says so. */
  goes: (page: WebContents, url: string, onAsk: () => void) => true | Promise<boolean>;
  /** A frame of it goes to one, or a press lands in it, or it opens a tab or a window there. */
  mayUse: (page: WebContents, place: Place) => boolean;
  hasScript: (page: WebContents) => boolean;
  /** The machine of whoever has it, or left a script there, when `reached` is not that same one: null in `reached` is this computer or its network. */
  strangerTo: (page: WebContents, reached: string | null) => string | null;
  /** Nobody pressed in it, and a script an agent left there is what takes it elsewhere. */
  strays: (page: WebContents, url: string) => boolean;
};
let agentRules: AgentRules = { goes: () => true, mayUse: () => true, hasScript: () => false, strangerTo: () => null, strays: () => false };
export const setAgentRules = (rules: AgentRules): void => void (agentRules = rules);

/** Pages with something written in them since they loaded. */
const typedIn = new Set<number>();
/** How the last document of each page was asked for, and whether the one that is there came of a form that was sent. */
const askedBy = new Map<number, string>();
const posted = new Set<number>();
/** What each window can run right now; a chord inside one of its pages is checked against this. */
const liveCommands = new WeakMap<WebContents, LiveCommand[]>();
const keyboardLayouts = new WeakMap<WebContents, KeyboardLayout>();
/** `machine`: where the page's workspace lives, known before its stack loads. */
const pendingRestores = new Map<string, { snapshot: NavSnapshot; machine: string | null; expires: number }>();
/**
 * will-attach-webview sees the webview's params, did-attach-webview sees its
 * webContents, and nothing carries an id from one to the other. Both fire in
 * attach order for one window, so a queue pairs them.
 */
const attachQueues = new WeakMap<WebContents, Attach[]>();
export type Attach = { partition: string; token: string | null; at: number };
/**
 * A will-attach whose did-attach has not come by now never will (the webview
 * left the page first), and must not be paired with the next one.
 */
export const ATTACH_TTL_MS = 5000;

/** The pages' session and the incognito one, each set up the first time a page needs it. */
const pageSessions = new Map<string, Session>();
const pageSessionSet = new WeakSet<Session>();
/** The guests attached in each incognito session, by webContents id. */
const incognitoGuests = new Map<string, Set<number>>();
const incognitoWipes = new Map<string, ReturnType<typeof setTimeout>>();

/** Where the relay listens and what it asks for: proxy auth can come without a page (a service worker's fetch). */
let relayAuth: { port: number; token: string } | null = null;
let loginHooked = false;

/**
 * Electron 44 delivers proxy and site auth on `app`. The relay's challenge is
 * answered with its token; a page's own sign-in (basic or digest auth) asks
 * the person over that page. Anything else keeps Electron's default: no answer.
 */
function hookLogin(): void {
  if (loginHooked) return;
  loginHooked = true;
  app.on("login", (event, webContents, details, authInfo, callback) => {
    if (authInfo.isProxy) {
      if (authInfo.host !== "127.0.0.1" || !relayAuth || authInfo.port !== relayAuth.port) return;
      event.preventDefault();
      callback(relayAuth.token, relayAuth.token);
      return;
    }
    if (!webContents || !pageSessionSet.has(webContents.session)) return;
    const target = promptTarget(webContents);
    const origin = originOf(details.url);
    if (!target || !origin) return;
    event.preventDefault();
    void ask(target, {
      kind: "auth",
      origin,
      realm: authInfo.realm.slice(0, 200),
      secure: origin.startsWith("https:"),
    }).then((reply) => {
      if (!reply || !("username" in reply)) return callback();
      noteSignedIn(origin);
      callback(reply.username, reply.password);
    });
  });
}

/** The machine each guest's workspace lives on, by webContents id; a guest on this Mac has none. */
const guestMachines = new Map<number, string>();

/** A login popup reaches the machine its opener does. */
function machineOf(webContentsId: number | undefined): string | null {
  if (webContentsId === undefined) return null;
  const opener = popups.get(webContentsId)?.pageId;
  return guestMachines.get(webContentsId) ?? (opener === undefined ? null : (guestMachines.get(opener) ?? null));
}

/** The window says which machine a page's workspace lives on, as soon as it attaches. */
export function setGuestMachine(guest: WebContents, alias: string | null): void {
  if (alias) guestMachines.set(guest.id, alias);
  else guestMachines.delete(guest.id);
}

let relay: RemoteRelay | null = null;
let machinesQueue: Promise<void> = Promise.resolve();

/**
 * Every other machine a workspace lives on, by alias; null for one that is
 * not connected, so its name fails instead of reaching this Mac. While there
 * is any, every page's loopback goes through the relay (see remote-proxy.ts),
 * which takes `<alias>.localhost` to that machine and the rest to this Mac.
 * Names that cannot be loopback skip it, so browsing never egresses from a VPS.
 */
export function setMachines(machines: ReadonlyMap<string, Upstream | null>): Promise<void> {
  const apply = () => applyMachines(machines);
  machinesQueue = machinesQueue.then(apply, apply);
  return machinesQueue;
}

/** The names of the person's other machines, and which is reached at each address that is not this computer's: over ssh, it is this one's end of the tunnel. */
let machinesNow: { names: ReadonlySet<string>; hosts: ReadonlyMap<string, string> } = { names: new Set(), hosts: new Map() };
/** Every name there was: a page of one that is not theirs any more does not become this computer's. */
const machinesEver = new Set<string>();

/** The other machine a host is. */
function machineAt(host: string): string | null {
  const alias = aliasOfHost(host);
  return alias && machinesEver.has(alias) ? alias : (machinesNow.hosts.get(host) ?? null);
}

async function applyMachines(machines: ReadonlyMap<string, Upstream | null>): Promise<void> {
  const hosts = [...machines].flatMap(([alias, at]) => (at && !isPlainLoopback(at.host) ? [[at.host.toLowerCase(), alias] as const] : []));
  machinesNow = { names: new Set(machines.keys()), hosts: new Map(hosts) };
  for (const alias of machines.keys()) machinesEver.add(alias);
  hookLogin();
  const sessions = [pageSession(partitionFor()), pageSession(partitionFor(true))];
  if (machines.size === 0) {
    if (!relay) return;
    const closing = relay;
    relay = null;
    relayAuth = null;
    await Promise.all(sessions.map((ses) => ses.setProxy({ mode: "direct" })));
    await closing.close();
    return;
  }
  const started = !relay;
  relay ??= await startRelay();
  relay.setMachines(machines);
  relayAuth = { port: relay.port, token: relay.token };
  if (!started) return;
  const rules = { mode: "fixed_servers" as const, proxyRules: `127.0.0.1:${relay.port}`, proxyBypassRules: relayBypassRules() };
  // `<-loopback>` drops Chromium's implicit bypass, so `localhost` reaches the relay too.
  await Promise.all(sessions.map((ses) => ses.setProxy(rules)));
  // Pages already open kept their direct connections; new ones go through the relay.
  await Promise.all(sessions.map((ses) => ses.closeAllConnections()));
}

/** A page of a remote workspace that asks for plain loopback: the main frame moves to the machine's name, the rest says which machine. */
function routeToMachines(ses: Session, network: LocalNetwork): void {
  // The next document is here, and may ask for its own before anybody hears that it came up.
  ses.webRequest.onResponseStarted(({ resourceType, webContentsId }) => {
    if (resourceType === "mainFrame" && webContentsId !== undefined) silent.delete(webContentsId);
  });
  ses.webRequest.onBeforeRequest((details, callback) => {
    noteAsked(details.id, details.url);
    const isPage = details.resourceType === "mainFrame";
    if (isPage && details.webContentsId !== undefined) askedBy.set(details.webContentsId, details.method);
    if (!isPage && details.webContentsId !== undefined && silent.has(details.webContentsId)) return callback({ cancel: true });
    const alias = details.resourceType === "mainFrame" || details.resourceType === "subFrame" ? machineOf(details.webContentsId) : null;
    const moved = onMachine(details.url, alias);
    // Under its new name it comes here again.
    if (moved !== details.url) return callback({ redirectURL: moved });
    const leave = agentLeave(details);
    if (leave === false) return callback({ cancel: true });
    const may = network.may(details as Going);
    if (may === true && leave === true) return callback({});
    void Promise.all([may, leave]).then(([may, leave]) => callback(may && leave ? {} : { cancel: true }), () => callback({ cancel: true }));
  });
}

/**
 * What an agent's page asks for that is another page. Everything that takes the page itself somewhere comes by here, by whatever way:
 * a press, a script, its way back, or a site that sends it on. While it waits for the person the page stays as it is.
 */
function agentLeave({ resourceType, webContentsId, url }: OnBeforeRequestListenerDetails): boolean | Promise<boolean> {
  if (webContentsId === undefined || (resourceType !== "mainFrame" && resourceType !== "subFrame")) return true;
  const popup = agentPopups.has(webContentsId) ? popupPages.get(webContentsId) : undefined;
  const page = guests.get(popup ? popups.get(webContentsId)!.pageId : webContentsId)?.guest;
  if (!page || !isLocked(page)) return true;
  if (resourceType === "subFrame") {
    // Before it ran one, its frames are the page's own. After, nobody can tell.
    if (!agentRules.hasScript(page) || agentRules.mayUse(page, { url, origin: "null" })) return true;
    tellAgent(page, `A frame of ${siteOf(url)} was not loaded: the user has not let you use that site. Go there with browser_navigate to ask them.`);
    return false;
  }
  // Main loads it again itself.
  if (shut.has(page.id)) return true;
  const goes = agentRules.goes(page, url, () => {
    if (!popup) setHeldTo(page, siteOf(url));
  });
  if (goes === true) return true;
  return goes.then((yes) => {
    if (!popup) setHeldTo(page, null);
    // It stays where it was, and does not show that it was turned down.
    const going = popup ?? page;
    if (!yes && !going.isDestroyed()) going.stop();
    return yes;
  });
}

/** What keeps the web out of this computer and its network, for each session. */
const networks = new Map<string, LocalNetwork>();
const placesOf = new Map<string, Places>();

/** Whether a host is on this computer or its network, by the address its name leads to now. */
export async function isNear(host: string): Promise<boolean> {
  const partition = partitionFor();
  pageSession(partition);
  return (await placesOf.get(partition)!.of(host)) !== "web";
}

function localNetwork(ses: Session, partition: string): LocalNetwork {
  const places = new Places(
    async (host) => (await ses.resolveHost(host)).endpoints.map(({ address }) => address),
    (host) => machinesNow.hosts.has(host),
  );
  placesOf.set(partition, places);
  const network = new LocalNetwork({
    places,
    pageUrl: ({ webContentsId }) => (webContentsId === undefined ? null : (guests.get(webContentsId)?.guest ?? popupPages.get(webContentsId))?.getURL()) ?? null,
    machineOf: ({ url, webContentsId }) => {
      const { hostname, protocol } = new URL(url);
      // Only a plain-HTTP request for `localhost` tells the relay whose it is.
      const alias = aliasOfHost(hostname) ?? (protocol === "http:" && isPlainLoopback(hostname) ? machineOf(webContentsId) : null);
      return alias && machinesNow.names.has(alias) ? alias : (machinesNow.hosts.get(hostname) ?? null);
    },
    machineAt,
    allows: (request, reach) => allowsReach(request, reach, partition),
  });
  networks.set(partition, network);
  return network;
}

/** What the person let each page reach while an agent of another machine had it: a page asks for many things, and they are asked once. */
const lent = new Map<number, Set<string>>();
/** Another document is there. */
function forgetReach(id: number, partition: string) {
  lent.delete(id);
  networks.get(partition)?.forget(id);
}

async function allowsReach({ webContentsId }: Going, { origin, kind, machine }: Reach, partition: string): Promise<{ allow: boolean; kept: boolean } | null> {
  const decided = verdict(decisionsFor(partition), origin, [kind]);
  // A service worker whose pages have all gone has nobody to show it to, and an agent may have left it at work.
  if (webContentsId === undefined && pagesAt(origin, partition).length === 0) return { allow: false, kept: true };
  // What they let the site reach is not for an agent of another machine, which has no other way there.
  const loans = decided.answer === "allow" ? strangersAt(webContentsId, origin, partition, machine).map(([id, stranger]) => [id, `${stranger} ${origin} ${kind} ${machine ?? ""}`] as const) : [];
  const owed = loans.find(([id, loan]) => !lent.get(id)?.has(loan));
  if (decided.answer !== "ask" && !owed) return { allow: decided.answer === "allow", kept: true };
  const target = targetOf(owed?.[0] ?? webContentsId, origin, partition);
  const reply = target && (await ask(target, { kind: "permission", origin, permissions: [kind], ...(machine && { machine }) }));
  if (!reply || !("allow" in reply)) return null;
  if (reply.allow) for (const [id, loan] of loans) lent.set(id, (lent.get(id) ?? new Set()).add(loan));
  if (reply.remember) remember(partition, origin, [kind], reply.allow ? "allow" : "block");
  return { allow: reply.allow, kept: reply.remember };
}

/** The pages a request may be of that an agent of another machine has, and that machine. A service worker names none: it serves all of its site's. */
function strangersAt(id: number | undefined, origin: string, partition: string, machine: string | null): [number, string][] {
  const ids = id === undefined ? pagesAt(origin, partition) : [id];
  return ids.flatMap((at) => {
    const page = pageOf(at);
    const stranger = page ? agentRules.strangerTo(page, machine) : null;
    return stranger ? [[at, stranger] as [number, string]] : [];
  });
}

/** The pages and popups with a document of a site, also in a frame. */
function pagesAt(origin: string, partition: string): number[] {
  const pages = [...[...guests.values()].map(({ guest }) => guest), ...popupPages.values()];
  return pages.filter((page) => !page.isDestroyed() && partitionOf(page.session) === partition && isAt(page, origin)).map(({ id }) => id);
}

/** Whether a page has a document of an origin, also in a frame. A blank one is of whoever opened it, which only the frame says. */
function isAt(page: WebContents, origin: string): boolean {
  if (originOf(page.getURL()) === origin) return true;
  return (page.mainFrame?.framesInSubtree ?? []).some((frame) => {
    try {
      return frame.origin === origin;
    } catch {
      // It went meanwhile.
      return false;
    }
  });
}

/** Where a request's question shows. A service worker's shows over a page of its site. */
function targetOf(id: number | undefined, origin: string, partition: string): PromptTarget | null {
  const at = id ?? pagesAt(origin, partition)[0];
  if (at === undefined) return null;
  const guest = guests.get(at);
  return guest ? { host: guest.host, pageId: at } : (popups.get(at) ?? null);
}

/** Whether a page may name this as its icon: main asks for it on its behalf. */
export function mayAskFor(url: string, page: string, partition: string): Promise<boolean> {
  // A tab has its icon before its page is loaded, and any page is.
  pageSession(partition);
  return networks.get(partition)?.isWithin(url, page) ?? Promise.resolve(false);
}

/** Main's own request through the pages' session, which the rules for theirs would stop. */
export async function fetchAsMain(url: string, partition: string, init: RequestInit): Promise<Response> {
  const ses = pageSession(partition);
  const over = networks.get(partition)?.expect(url);
  try {
    return await ses.fetch(url, init);
  } finally {
    over?.();
  }
}

/**
 * The pages' session, the incognito one, or the previews': none of the app
 * window's CSP, and the same guards for each.
 */
export function pageSession(partition: string): Session {
  const existing = pageSessions.get(partition);
  if (existing) return existing;
  const ses = session.fromPartition(partition);
  if (partition === FILES_PARTITION) serveFiles(ses);
  else routeToMachines(ses, localNetwork(ses, partition));
  ses.registerPreloadScript({ type: "service-worker", filePath: WORKER_PRELOAD });
  // The only onBeforeSendHeaders on a page session: Electron keeps one listener per event.
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    // Nothing is loaded ahead of a visit (speculation rules, `rel="prefetch"`): that is a GET to wherever the page names, this computer
    // too, by no card. Chromium 152 has no feature that turns speculation rules off; each says what it is in a header no page can write.
    if (/\bprefetch\b/.test(details.requestHeaders["Sec-Purpose"] ?? "")) return callback({ cancel: true });
    noteSent(details.id, details.url, details.requestHeaders);
    callback({
      requestHeaders: machineHeaders(
        outgoingHeaders(details.requestHeaders, details.url),
        details.url,
        machineOf(details.webContentsId),
      ),
    });
  });
  ses.webRequest.onCompleted(({ id }) => noteOver(id));
  ses.webRequest.onErrorOccurred(({ id }) => noteOver(id));
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    void requestPermission(contents, permission, details, partition).then(callback, () => callback(false));
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    checkPermission(contents, permission, originOf(details.requestingUrl) ?? originOf(requestingOrigin), details.mediaType, partition),
  );
  // Screen sharing goes through macOS's own picker, which is the consent. Where there is none, it is refused.
  ses.setDisplayMediaRequestHandler((_request, callback) => callback({}), { useSystemPicker: true });
  // Downloads need no gesture, so a page could fill the disk; a burst past this is cancelled.
  const allowDownload = createRateLimiter(10, 60_000);
  ses.on("will-download", (_event, item, contents) => {
    const target = contents ? promptTarget(contents) : null;
    const page = target && guests.get(target.pageId)?.guest;
    const isAgents = Boolean(page && isLocked(page));
    // A page an agent uses downloads what the agent asked it for, one for each thing it does there.
    if (!allowDownload() || (isAgents && !presses.take(page!))) {
      item.cancel();
      return;
    }
    trackDownload(item, target ? { host: target.host, pageId: target.pageId } : null, isAgents);
    if (!isAgents) return;
    const name = plainName(item.getFilename());
    tellAgent(page!, `The page sent a file, ${name}. ${runsWhenOpened(name) ? "It runs when it is opened, so it waits for the user in the page's downloads" : "It is in the user's downloads"}, and is not on your machine.`);
  });
  pageSessions.set(partition, ses);
  pageSessionSet.add(ses);
  return ses;
}

let certificatesGuarded = false;

/**
 * Site decisions the person asked to keep, as the window last sent them; the
 * window stores them. An incognito session remembers its own, in memory, and
 * forgets them with its sign-ins.
 */
let siteDecisions: SitePermissions = {};
const incognitoDecisions = new Map<string, SitePermissions>();

export function setSitePermissions(value: unknown): void {
  siteDecisions = parseSitePermissions(value);
}

function decisionsFor(partition: string): SitePermissions {
  return isIncognitoPartition(partition) ? (incognitoDecisions.get(partition) ?? {}) : siteDecisions;
}

function remember(partition: string, origin: string, kinds: SitePermission[], decision: SiteDecision): void {
  if (isIncognitoPartition(partition)) {
    incognitoDecisions.set(partition, decide(incognitoDecisions.get(partition) ?? {}, origin, kinds, decision));
  } else {
    siteDecisions = decide(siteDecisions, origin, kinds, decision);
  }
}

/** Where a page's questions show: over the page itself, or over the one that opened its popup. */
function promptTarget(contents: WebContents): PromptTarget | null {
  const guest = guests.get(contents.id);
  if (guest && guest.guest === contents) return { host: guest.host, pageId: contents.id };
  return popups.get(contents.id) ?? null;
}

/** The page a guest is, or the one that opened it if it is a window. */
const pageOf = (id: number): WebContents | undefined => guests.get(popups.get(id)?.pageId ?? id)?.guest;

/** Whether an agent has a page, or left a script in it: also in the windows it opened. */
function servesAgent(contents: WebContents): boolean {
  const page = pageOf(contents.id);
  return agentPopups.has(contents.id) || (page !== undefined && (isLocked(page) || agentRules.hasScript(page)));
}

/** What the person decided of a site. An agent has none of what they let it use themself: that is asked again each time. */
function decidedFor(contents: WebContents | null, partition: string, origin: string, kinds: SitePermission[]): Verdict {
  const decided = verdict(decisionsFor(partition), origin, kinds);
  return decided.answer === "allow" && !kinds.every(isNearPermission) && contents && servesAgent(contents) ? { answer: "ask", kinds } : decided;
}

/** Chromium's question, answered from what the person decided, or put to them over the page. */
async function requestPermission(
  contents: WebContents,
  permission: string,
  details: PermissionRequest & { mediaTypes?: string[]; externalURL?: string },
  partition: string,
): Promise<boolean> {
  // While an agent uses the page, what it does there stays there: the person's screen, pointer and clipboard are not its own.
  if (alwaysAllowed(permission)) return !isLocked(contents);
  // A link to another app that no navigation guard saw: a frame's, or a redirect's.
  if (permission === "openExternal") return details.externalURL ? askForApp(contents, details.externalURL) : false;
  const kinds = permissionKinds(permission, details.mediaTypes);
  const origin = originOf(details.requestingUrl) ?? originOf(contents.getURL());
  const target = promptTarget(contents);
  if (!kinds || !origin || !target) return false;
  const decided = decidedFor(contents, partition, origin, kinds);
  if (decided.answer === "block") return false;
  if (decided.answer === "ask") {
    const reply = await ask(target, { kind: "permission", origin, permissions: decided.kinds });
    if (!reply || !("allow" in reply)) return false;
    if (reply.remember) remember(partition, origin, decided.kinds, reply.allow ? "allow" : "block");
    if (!reply.allow) return false;
  }
  return systemAllows(target, kinds);
}

/** What a page may read without asking: only what the person already allowed. */
function checkPermission(contents: WebContents | null, permission: string, origin: string | null, mediaType: string | undefined, partition: string): boolean {
  if (alwaysAllowed(permission)) return true;
  const kinds = permissionKinds(permission, mediaType === "unknown" ? undefined : mediaType);
  if (!kinds || !origin) return false;
  return decidedFor(contents, partition, origin, kinds).answer === "allow";
}

const PRIVACY_PANES: Partial<Record<SitePermission, string>> = {
  camera: "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
};

/**
 * macOS has its own say over the camera and microphone. The first time, it
 * asks; once it has said no, the page is refused and the person is told where
 * to change that.
 */
async function systemAllows(target: PromptTarget, kinds: SitePermission[]): Promise<boolean> {
  if (!IS_MAC) return true;
  const blocked: SitePermission[] = [];
  for (const kind of kinds) {
    if (kind !== "camera" && kind !== "microphone") continue;
    const status = systemPreferences.getMediaAccessStatus(kind);
    if (status === "granted") continue;
    if (status === "not-determined" && (await systemPreferences.askForMediaAccess(kind).catch(() => false))) continue;
    blocked.push(kind);
  }
  if (blocked.length === 0) return true;
  void ask(target, { kind: "system", permissions: blocked }).then((reply) => {
    const pane = blocked[0] && PRIVACY_PANES[blocked[0]];
    if (reply && "settings" in reply && reply.settings && pane) void shell.openExternal(pane);
  });
  return false;
}

/** Per page, so one page asking to open Zoom over and over can't bury the others' questions. */
const appLimits = new Map<number, () => boolean>();

/**
 * Another app's link (zoommtg:, slack:, vscode:) opens only after the person
 * says yes over the page. A scheme no app on this Mac handles is dropped.
 */
async function askForApp(contents: WebContents, url: string): Promise<boolean> {
  const scheme = externalScheme(url);
  const target = promptTarget(contents);
  if (!scheme || !target || agentDrives(contents)) return false;
  const name = app.getApplicationNameForProtocol(url).replace(/\.app$/i, "");
  if (!name) return false;
  let allow = appLimits.get(target.pageId);
  if (!allow) {
    allow = createRateLimiter(3, 10_000);
    appLimits.set(target.pageId, allow);
  }
  if (!allow()) return false;
  const origin = originOf(contents.getURL()) ?? "";
  const reply = await ask(target, { kind: "external", origin, app: name, scheme });
  return reply !== null && "open" in reply && reply.open;
}

function openApp(contents: WebContents, url: string): void {
  void askForApp(contents, url).then((open) => {
    if (open) void openExternal(url);
  });
}

/**
 * Google's sign-in turns away embedded Chromium, so on its pages a page or a
 * popup goes by Firefox's name, and by its own again once it leaves. Most
 * arrive there by a redirect, from the site that asked for the sign-in.
 *
 * Never set the agent while a redirect is being handled: Chromium reloads a
 * loading page when its agent changes, which destroys the navigation still on
 * the stack and aborts the whole app. A redirect's own requests and scripts go
 * by the header rewrite and the preload; the agent catches up when it settles.
 */
function followSignIn(contents: WebContents): void {
  const follow = (url: string) => {
    const agent = isGoogleSignIn(url) ? firefoxUserAgent() : contents.session.getUserAgent();
    if (contents.getUserAgent() !== agent) contents.setUserAgent(agent);
  };
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) follow(details.url);
  });
  contents.on("did-stop-loading", () => follow(contents.getURL()));
}

/**
 * Hosts whose invalid certificate the person chose to get past on Crew's own
 * error page, as the window last sent them. Only the window's IPC sets them:
 * nothing a page or an agent driving one can call reaches it.
 */
let certificateExceptions = new Set<string>();

export function setCertificateExceptions(value: unknown): void {
  const next = new Set(parseCertificateExceptions(value));
  const dropped = [...certificateExceptions].some((host) => !next.has(host));
  certificateExceptions = next;
  // Chromium keeps a connection it let through open and reuses it; one to a host no longer trusted must not carry on.
  if (dropped) for (const ses of pageSessions.values()) void ses.closeAllConnections();
}

/**
 * Local dev servers get past a bad certificate, and so do the hosts the person
 * let through, for the page and everything it loads; everything else keeps
 * Chromium's refusal, which the window shows as its error page.
 */
function guardCertificates(): void {
  if (certificatesGuarded) return;
  certificatesGuarded = true;
  app.on("certificate-error", (event, wc, url, _error, _cert, callback) => {
    if (!pageSessionSet.has(wc.session)) return;
    event.preventDefault();
    const host = certificateHost(url);
    callback(certificateBypass(url) || (host !== null && certificateExceptions.has(host)));
  });
}

function attachQueue(host: WebContents): Attach[] {
  let queue = attachQueues.get(host);
  if (!queue) {
    queue = [];
    attachQueues.set(host, queue);
  }
  return queue;
}

let partitionsSwept: Promise<void> | null = null;

/**
 * For a while each workspace kept its own sign-ins, in a partition of its
 * own. Every page shares the app's session now, so those go: nothing reads
 * them, and nothing is copied out of them.
 */
export function sweepWorkspacePartitions(): Promise<void> {
  partitionsSwept ??= (async () => {
    const dir = path.join(app.getPath("userData"), "Partitions");
    const names = await readdir(dir).catch(() => [] as string[]);
    await Promise.all(
      names
        .filter((name) => name.startsWith("crew-browser-ws-"))
        .map((name) => rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {})),
    );
  })();
  return partitionsSwept;
}

/** Hooks a window so every <webview> it creates is vetted, hardened, and wired before its page runs. */
export function installBrowser(win: BrowserWindow): void {
  void sweepWorkspacePartitions();
  guardCertificates();
  hookLogin();
  const host = win.webContents;
  setTabWindow(host);
  // What an agent may do is given by a press here (agent-host.ts).
  presses.watch(host);
  host.once("destroyed", () => {
    dropHost(host);
    forgetHost(host);
  });
  // A reload or a crash takes the window's webviews and its question cards
  // with it: nothing it had asked or was attaching will be answered.
  const restarted = () => {
    dropHost(host);
    attachQueues.delete(host);
  };
  host.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) restarted();
  });
  host.on("render-process-gone", restarted);
  host.on("will-attach-webview", (event, prefs, params) => {
    const decision = attachDecision(params);
    if (!decision.allow) {
      event.preventDefault();
      return;
    }
    // The attribute is how a preload arrives; the merged prefs are what Electron uses.
    delete params.preload;
    const { partition } = decision;
    pageSession(partition);
    hardenWebPreferences(prefs as Record<string, unknown>, GUEST_PRELOAD, partition);
    // A page with no background of its own gets the one a browser gives it, not the panel's dark behind black text.
    prefs.transparent = false;
    const token = decision.restoreToken;
    if (token && pendingRestores.has(token)) {
      // restore() only works on a webContents that has never loaded anything.
      params.src = "";
      attachQueue(host).push({ partition, token, at: Date.now() });
    } else {
      if (token) params.src = "about:blank";
      attachQueue(host).push({ partition, token: null, at: Date.now() });
    }
  });
  host.on("did-attach-webview", (_event, guest) => {
    const attach = pairAttach(attachQueue(host), partitionOf(guest.session), Date.now());
    if (!attach) return;
    register(host, guest, attach.partition);
    if (attach.token) restore(guest, attach.token);
  });
}

/** The page partition whose session this is, when exactly one is. */
function partitionOf(ses: Session | undefined): string | null {
  const found = [...pageSessions].filter(([, page]) => page === ses);
  return found.length === 1 ? (found[0]?.[0] ?? null) : null;
}

/**
 * The will-attach a guest that just attached came from. They come in order,
 * so whatever is ahead of it was left behind by a webview that never attached:
 * an entry of another partition than the guest's, or one past its time with a
 * newer one behind it. A guest with no entry left still gets its own
 * partition's guards.
 */
export function pairAttach(queue: Attach[], partition: string | null, now: number): Attach | null {
  const stale = (entry: Attach) =>
    (partition !== null && entry.partition !== partition) || (now - entry.at > ATTACH_TTL_MS && queue.length > 1);
  while (queue.length > 0 && stale(queue[0] as Attach)) queue.shift();
  return queue.shift() ?? (partition === null ? null : { partition, token: null, at: now });
}

function restore(guest: WebContents, token: string): void {
  const pending = pendingRestores.get(token);
  pendingRestores.delete(token);
  if (!pending) return;
  // Before the stack loads, so a saved `localhost` goes to the machine and not to this Mac.
  setGuestMachine(guest, pending.machine);
  const { snapshot } = pending;
  guest.navigationHistory.restore(snapshot).catch(() => {
    // The stack is a convenience; the page is not. Fall back to its URL.
    const active = snapshot.entries[snapshot.index];
    if (active && !guest.isDestroyed()) void guest.loadURL(active.url).catch(() => {});
  });
}

export function prepareRestore(token: string, snapshot: NavSnapshot, machine: string | null): void {
  const now = Date.now();
  for (const [key, entry] of pendingRestores) if (entry.expires < now) pendingRestores.delete(key);
  pendingRestores.set(token, { snapshot, machine, expires: now + RESTORE_TTL_MS });
}

export function setLiveCommands(host: WebContents, commands: LiveCommand[]): void {
  liveCommands.set(host, commands);
}

export function setKeyboardLayout(host: WebContents, layout: KeyboardLayout | undefined): void {
  if (layout) keyboardLayouts.set(host, layout);
  else keyboardLayouts.delete(host);
}

/** A guest the asking window actually embeds; ids from the renderer are never trusted on their own. */
/**
 * Where memory goes, in the trace: the pages' guests as this file keeps them,
 * and the app's own windows. A guest's tab and whether an agent holds it
 * come from the tabs agents have reached.
 */
export function startBrowserMemoryTrace(): void {
  startMemoryTrace({
    guests: () => [...guests.values()].map((entry) => entry.guest),
    tabOf: tabOfGuest,
    held: isHeld,
    windows: () => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && isAppWindow(contents)),
  });
}

/** A line over a page, answering nothing; it goes when closed or when the page navigates. */
export function noticeOnPage(webContentsId: number, origin: string, text: string): void {
  const entry = guests.get(webContentsId);
  if (!entry || entry.guest.isDestroyed()) return;
  void ask({ host: entry.host, pageId: webContentsId }, { kind: "notice", origin, text });
}

/** One of the app's own windows: not a page, and not a popup a page opened. */
export function isAppWindow(contents: WebContents): boolean {
  return contents.getType() === "window" && !guests.has(contents.id) && !popups.has(contents.id);
}

export function ownedGuest(host: WebContents, id: number): WebContents | null {
  const entry = guests.get(id);
  if (!entry || entry.host !== host || entry.guest.isDestroyed()) return null;
  return entry.guest;
}


function openTab(host: WebContents, request: OpenTabRequest): void {
  if (!host.isDestroyed()) host.send(CHANNELS.openTab, request);
}

/**
 * Whatever an incognito session gathered goes once its last page does: cookies,
 * storage, cache and HTTP auth. Electron keeps an in-memory session for the
 * app's lifetime, so without this a new incognito tab would still be signed in.
 */
async function wipeIncognito(partition: string): Promise<void> {
  incognitoDecisions.delete(partition);
  const ses = pageSessions.get(partition);
  if (!ses) return;
  await Promise.allSettled([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache(), ses.clearHostResolverCache()]);
  await ses.closeAllConnections().catch(() => {});
}

/** Keeps the incognito session's sign-ins while `guest` is up. */
function trackIncognito(guest: WebContents, partition: string): void {
  clearTimeout(incognitoWipes.get(partition));
  incognitoWipes.delete(partition);
  let open = incognitoGuests.get(partition);
  if (!open) {
    open = new Set();
    incognitoGuests.set(partition, open);
  }
  open.add(guest.id);
  const id = guest.id;
  guest.once("destroyed", () => {
    const left = incognitoGuests.get(partition);
    left?.delete(id);
    if (left && left.size > 0) return;
    incognitoGuests.delete(partition);
    incognitoWipes.set(
      partition,
      setTimeout(() => {
        incognitoWipes.delete(partition);
        void wipeIncognito(partition);
      }, INCOGNITO_WIPE_MS),
    );
  });
}

function register(host: WebContents, guest: WebContents, partition: string): void {
  const id = guest.id;
  guests.set(id, { guest, host });
  noteGuestsChanged();
  guest.once("destroyed", () => {
    noteGuestsChanged();
    if (guests.get(id)?.guest === guest) guests.delete(id);
    guestMachines.delete(id);
    appLimits.delete(id);
    quieted.delete(id);
    lent.delete(id);
    for (const held of [typedIn, posted, askedBy, shut, silent]) held.delete(id);
    arrived(guest);
    dropPrompts(id);
  });
  if (isIncognitoPartition(partition)) trackIncognito(guest, partition);

  presses.watch(guest);
  const allowOpen = createRateLimiter(4, 2000);
  guest.setWindowOpenHandler((details) => windowOpen(host, guest, id, partition, details, allowOpen));
  guest.on("did-create-window", (child) => {
    guardPopup(host, id, partition, child, allowOpen);
    if (!agentDrives(guest)) return;
    child.showInactive();
    agentPopups.add(child.webContents.id);
  });
  if (partition === FILES_PARTITION) {
    guardPreview(host, guest);
    followFile(guest);
  } else {
    guardNavigation(guest);
    followSignIn(guest);
  }
  // A question asked by the page it left is no longer the page's to answer.
  guest.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) dropPrompts(id);
  });
  guest.on("did-navigate", () => {
    arrived(guest);
    quieted.delete(id);
    typedIn.delete(id);
    if (askedBy.get(id) === "POST") posted.add(id);
    else posted.delete(id);
    forgetReach(id, partition);
  });
  // The window hears nothing of a press inside a page.
  guest.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type === "mouseDown" && !host.isDestroyed() && !agentDrives(guest)) host.send(CHANNELS.pressed, id);
  });
  const responsive = (hung: boolean) => {
    if (!host.isDestroyed() && !(hung && isAsking(id))) host.send(CHANNELS.responsive, { webContentsId: id, hung });
  };
  guest.on("unresponsive", () => responsive(true));
  guest.on("responsive", () => responsive(false));

  forwardCommands(host, guest);
  // An agent's click hands its page the window's keyboard for a moment. Its own keys never come this way (press.ts).
  guest.on("before-input-event", (event) => {
    if (isLocked(guest) || shut.has(id)) event.preventDefault();
  });
  guest.on("before-mouse-event", (event) => {
    if (shut.has(id)) event.preventDefault();
  });
  nameFrames(guest, id);
  guest.on("will-prevent-unload", (event) => askToLeave(guest, event));

  guest.on("context-menu", (_event, params) => {
    const win = BrowserWindow.fromWebContents(host);
    if (!win) return;
    Menu.buildFromTemplate(contextMenu(host, guest, partition, params)).popup({ window: win });
  });
}

/**
 * A page with unsaved changes holds its leave. Chromium does not wait for an answer, so it stays, the person is asked over
 * it, and on a yes it goes again; a page an agent drives keeps the agent's rule (cdp-page.ts).
 */
function askToLeave(guest: WebContents, event: { preventDefault: () => void }): void {
  if (agentDrives(guest)) return;
  // Preventing the event is what lets the page go.
  if (isGoing(guest)) return event.preventDefault();
  if (heldForMain(guest)) return;
  const target = promptTarget(guest);
  if (!target) return;
  // The one that is there already asks the same.
  const asked = leaving.has(guest.id);
  if (asked) return;
  leaving.add(guest.id);
  void ask(target, { kind: "leave" }).then((reply) => {
    leaving.delete(guest.id);
    if (reply && "leave" in reply && reply.leave && !guest.isDestroyed()) letGo(guest);
  });
}
const leaving = new Set<number>();

/** Something was written in a page's form, by whoever. */
export function noteTyped(contents: WebContents): void {
  if (guests.has(contents.id)) typedIn.add(contents.id);
}
export const isTyped = (contents: WebContents): boolean => typedIn.has(contents.id);
export const wasPosted = (contents: WebContents): boolean => posted.has(contents.id);

/** The windows a page opened, also those the person had before an agent came: a script sends one of another site to a blank page of its own, and is in it. */
const popupsOf = (contents: WebContents): WebContents[] => [...popupPages].filter(([id, popup]) => popups.get(id)?.pageId === contents.id && !popup.isDestroyed()).map(([, popup]) => popup);
export const hasPopups = (contents: WebContents): boolean => popupsOf(contents).length > 0;
export const closePopups = (contents: WebContents): void => popupsOf(contents).forEach(closePopup);
const closePopup = (popup: WebContents) => BrowserWindow.fromWebContents(popup)?.destroy();

/** Keeps the person's keys, pointer and paste from a page, and what it would send, or lets it be again. */
export function shutPage(contents: WebContents, on: boolean): void {
  for (const held of [shut, silent]) if (on) held.add(contents.id);
  else held.delete(contents.id);
  if (!on) return;
  // The menu's paste goes to whoever has the keys, and asks no listener.
  const host = guests.get(contents.id)?.host;
  if (host && !host.isDestroyed() && contents.isFocused()) host.focus();
}

/** Whose frame that is: the page's it is in, or the one that opened its window. */
export const pageOfFrame = (token: string): number | undefined => frames.get(token);
function nameFrames(contents: WebContents, pageId: number): void {
  const name = (frame: WebFrameMain | null | undefined) => {
    if (!frame?.frameToken) return;
    frames.delete(frame.frameToken);
    frames.set(frame.frameToken, pageId);
    if (frames.size > FRAMES_KEPT) frames.delete(frames.keys().next().value!);
  };
  name(contents.mainFrame);
  contents.on("frame-created", (_event, { frame }) => name(frame));
  contents.on("did-frame-navigate", (_event, _url, _code, _status, _isMain, processId, routingId) => name(webFrameMain.fromId(processId, routingId)));
}

/** A press in a frame of an agent's page: the frame does not get it if the agent has no leave for its site. */
export function isKeptFromFrame(contents: WebContents, frame: WebFrameMain | null): boolean {
  if (!frame || !isLocked(contents) || agentRules.mayUse(contents, { url: frame.url, origin: frame.origin })) return false;
  tellAgent(contents, `That is in a frame of ${siteOf(frame.origin) ?? siteOf(frame.url) ?? "another site"}, which the user has not let you use, so the press did not get there. Go to it with browser_navigate to ask them.`);
  return true;
}

/** Closes the windows any page opened while an agent had it. */
export function closeAgentPopups(): void {
  for (const id of [...agentPopups]) {
    const popup = popupPages.get(id);
    if (popup && !popup.isDestroyed()) closePopup(popup);
  }
}

const DIALOGS: readonly DialogKind[] = ["alert", "confirm", "prompt"];
const DIALOG_TEXT = 4000;
/** How often each page has asked since it loaded, or Infinity once it was told to stop. */
const quieted = new Map<number, number>();

/** What a page says or asks with `alert`, `confirm` or `prompt`, shown over it. The page waits for the answer. */
export async function pageDialog(contents: WebContents, url: string, request: unknown): Promise<DialogAnswer> {
  const { type, text, value } = (request ?? {}) as Partial<DialogRequest>;
  const target = promptTarget(contents);
  if (!type || !DIALOGS.includes(type) || !target || agentDrives(contents)) return { native: true };
  const before = quieted.get(contents.id) ?? 0;
  if (before === Infinity) return { ok: false, value: "" };
  quieted.set(contents.id, before + 1);
  const reply = await ask(target, {
    kind: "dialog",
    origin: originOf(url) ?? "",
    type,
    text: String(text ?? "").slice(0, DIALOG_TEXT),
    value: String(value ?? "").slice(0, DIALOG_TEXT),
    again: before > 0,
  });
  if (!reply || !("ok" in reply)) return { ok: false, value: "" };
  if (reply.quiet) quieted.set(contents.id, Infinity);
  return { ok: reply.ok, value: reply.value };
}

/** Takes away what a site keeps in its session: its sign-ins, its files, all but what it may use. */
export async function clearSite(origin: unknown, incognito: boolean): Promise<void> {
  if (typeof origin !== "string" || originOf(origin) !== origin) return;
  const ses = pageSession(partitionFor(incognito));
  await ses.clearData({ origins: [origin] });
  await ses.clearAuthCache();
}

/** Takes away what every site keeps, or only what makes them load faster. Never from a private page: that goes with it. */
export async function clearData({ sites, cache }: Partial<ClearRequest>): Promise<void> {
  const ses = pageSession(partitionFor());
  if (sites) {
    await ses.clearStorageData();
    await ses.clearAuthCache();
  }
  if (cache) await ses.clearCache();
}

/** A chord the window runs is sent to it instead of reaching the page. */
function forwardCommands(host: WebContents, contents: WebContents): void {
  contents.on("before-input-event", (event, input) => {
    if (input.isComposing) return;
    const forward = resolveForward(
      {
        type: input.type,
        key: input.key,
        code: input.code,
        meta: input.meta,
        ctrl: input.control,
        alt: input.alt,
        shift: input.shift,
        isAutoRepeat: input.isAutoRepeat,
      },
      liveCommands.get(host) ?? [],
      IS_MAC,
      keyboardLayouts.get(host),
    );
    if (!forward) return;
    event.preventDefault();
    if (forward.run && !host.isDestroyed()) host.send(CHANNELS.command, forward.id);
  });
}

function windowOpen(
  host: WebContents,
  source: WebContents,
  openerId: number,
  partition: string,
  details: HandlerDetails,
  allowOpen: () => boolean,
): WindowOpenHandlerResponse {
  const decision = popupVerdict(details);
  // One that is shut has what an agent left in it, which would go on in the window.
  if (decision.action === "deny" || shut.has(openerId)) return { action: "deny" };
  // A tab, a window and the mail app are for who pressed something in the page.
  // An agent's page opens no app over what the person does.
  if (agentDrives(source) && (decision.action === "external" || decision.action === "ask")) return { action: "deny" };
  // Nor a site the person has not let the agent use: it is held back for them, as what a page opens by itself.
  if (agentDrives(source) && siteOf(details.url) && !agentRules.mayUse(source, { url: details.url, origin: "null" })) {
    if (!host.isDestroyed()) host.send(CHANNELS.heldBack, { openerId, url: details.url } satisfies HeldBack);
    tellAgent(source, `A tab to ${siteOf(details.url)} was held back: the user has not let you use that site. Go there with browser_navigate to ask them.`);
    return { action: "deny" };
  }
  const isAsked = decision.action === "download" || decision.action === "ask" || presses.take(source);
  if (!isAsked) {
    if (decision.action !== "external" && !host.isDestroyed()) host.send(CHANNELS.heldBack, { openerId, url: details.url } satisfies HeldBack);
    return { action: "deny" };
  }
  // The mail app counts against the same budget, or a page could spam it.
  if (!allowOpen()) return { action: "deny" };
  if (decision.action === "external") {
    void openExternal(decision.url);
    return { action: "deny" };
  }
  if (decision.action === "ask") {
    openApp(source, decision.url);
    return { action: "deny" };
  }
  if (decision.action === "download") {
    source.downloadURL(decision.url);
    return { action: "deny" };
  }
  const verdict = decision;
  if (verdict.action === "tab") {
    openTab(host, { url: verdict.url, background: verdict.background, openerId, incognito: isIncognitoPartition(partition) });
    return { action: "deny" };
  }
  // A preview has no sign-in for a popup to finish.
  if (partition === FILES_PARTITION) return { action: "deny" };
  // A login popup keeps window.opener, so it gets a real window in the same partition. One an agent opened does not come over what the person does.
  const quiet = agentDrives(source);
  // No close-guard preload: this window is supposed to be able to close itself.
  return {
    action: "allow",
    overrideBrowserWindowOptions: {
      autoHideMenuBar: true,
      ...(quiet && { show: false }),
      webPreferences: {
        preload: POPUP_PRELOAD,
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // The preload in every iframe as well, for a sign-in inside one; the sandbox still keeps Node out.
        nodeIntegrationInSubFrames: true,
        webSecurity: true,
      },
    },
  };
}

/** Applies to a popup's own popups too, however deep: a window with no handler would open unguarded. */
function guardPopup(
  host: WebContents,
  openerId: number,
  partition: string,
  window: BrowserWindow,
  allowOpen: () => boolean,
): void {
  const popup = window.webContents;
  const id = popup.id;
  nameFrames(popup, openerId);
  popups.set(id, { host, pageId: openerId, from: id });
  popupPages.set(id, popup);
  popup.once("destroyed", () => {
    popups.delete(id);
    agentPopups.delete(id);
    popupPages.delete(id);
    lent.delete(id);
    dropPrompts(id);
  });
  popup.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) dropPrompts(id);
  });
  popup.on("did-navigate", () => forgetReach(id, partition));
  nameWindow(window);
  presses.watch(popup);
  guardNavigation(popup);
  followSignIn(popup);
  popup.setWindowOpenHandler((details) => windowOpen(host, popup, openerId, partition, details, allowOpen));
  popup.on("did-create-window", (child) => guardPopup(host, openerId, partition, child, allowOpen));
}

function guardNavigation(contents: WebContents): void {
  const guard = (event: { url: string; preventDefault: () => void }) => {
    const verdict = navigationVerdict(event.url);
    if (verdict === "allow") {
      const entry = guests.get(contents.id);
      if (!entry || Date.now() - presses.usedAt(contents) < PRESS_MS || !agentRules.strays(contents, event.url)) return;
      event.preventDefault();
      if (!entry.host.isDestroyed()) entry.host.send(CHANNELS.heldBack, { openerId: contents.id, url: event.url } satisfies HeldBack);
      return;
    }
    event.preventDefault();
    // The mail app opens for who pressed something, as a new tab does, and never for an agent.
    if (verdict === "external") {
      if (!agentDrives(contents) && presses.take(contents)) void openExternal(event.url);
    } else if (verdict === "ask") openApp(contents, event.url);
    else if (verdict === "download") contents.downloadURL(event.url);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
}

/** A preview stays on files; a link to the web opens a browser tab beside it. */
function guardPreview(host: WebContents, guest: WebContents): void {
  const guard = (event: { url: string; preventDefault: () => void }) => {
    const verdict = previewNavigationVerdict(event.url);
    if (verdict === "allow") return;
    event.preventDefault();
    if (verdict === "tab") openTab(host, { url: event.url, background: false, openerId: guest.id, incognito: false });
    if (verdict === "external" && presses.take(guest)) void openExternal(event.url);
  };
  guest.on("will-navigate", guard);
  guest.on("will-redirect", guard);
}

function contextMenu(
  host: WebContents,
  guest: WebContents,
  partition: string,
  params: ContextMenuParams,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  const group = (next: MenuItemConstructorOptions[]) => {
    if (next.length === 0) return;
    if (items.length > 0) items.push({ type: "separator" });
    items.push(...next);
  };
  const link = navigationVerdict(params.linkURL) === "allow" && params.linkURL !== "about:blank";
  // An incognito page's new tabs are incognito already.
  const incognito = isIncognitoPartition(partition);
  const open = (inIncognito: boolean) => () =>
    openTab(host, { url: params.linkURL, background: true, openerId: guest.id, incognito: inIncognito });
  const saveAs = (url: string) => () => guest.downloadURL(url);
  group(
    link
      ? [
          { label: "Open link in new tab", click: open(incognito) },
          ...(incognito ? [] : [{ label: "Open link in private tab", click: open(true) }]),
          { label: "Open link in default browser", click: () => void openExternal(params.linkURL) },
          { type: "separator" },
          { label: "Save link as", click: saveAs(params.linkURL) },
          { label: "Copy link", click: () => clipboard.writeText(params.linkURL) },
        ]
      : [],
  );
  const image = params.mediaType === "image" && params.hasImageContents;
  const imageUrl = image && navigationVerdict(params.srcURL) === "allow" ? params.srcURL : null;
  group(
    image
      ? [
          ...(imageUrl
            ? [
                {
                  label: "Open image in new tab",
                  click: () => openTab(host, { url: imageUrl, background: true, openerId: guest.id, incognito }),
                },
              ]
            : []),
          { label: "Save image as", click: saveAs(params.srcURL) },
          { label: "Copy image", click: () => guest.copyImageAt(params.x, params.y) },
          { label: "Copy image address", click: () => clipboard.writeText(params.srcURL) },
        ]
      : [],
  );
  if (params.isEditable) {
    group([
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    ]);
  } else if (params.selectionText.trim()) {
    group([{ role: "copy" }]);
  }
  const history = guest.navigationHistory;
  group([
    { label: "Back", enabled: history.canGoBack(), click: () => history.goBack() },
    { label: "Forward", enabled: history.canGoForward(), click: () => history.goForward() },
    { label: "Reload", click: () => guest.reload() },
  ]);
  group([{ label: "Print", click: () => guest.print() }]);
  group([{ label: "Inspect element", click: () => guest.inspectElement(params.x, params.y) }]);
  return items;
}
