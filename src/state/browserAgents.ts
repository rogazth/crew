import type { AgentDoing, AgentInput, AgentsSay, CloseTabRequest, MountRequest, ShownPages } from "../lib/browser/bridge";
import { keepFocus } from "../lib/browser/keepFocus";
import { isWebUrl } from "../lib/browser/url";
import { newIdOf } from "../lib/client/registry";
import { browserHost, type BrowserHost } from "../lib/host";
import { hearLeave, startAccess } from "./browserAccessLive";
import { whereIs } from "./browserControls";
import { pageOf } from "./browserEvents";
import { dropHand, moveHand, tellHand } from "./browserHands";
import { isDriven, useHolds, useLeftRunning } from "./browserHolds";
import { load, pin, useLoaded } from "./browserLoaded";
import { startBrowserMachines } from "./browserMachines";
import { liveOf, openBrowser, useLive, usePages } from "./browserPages";
import { runFeeds } from "./machineFeed";
import { startOwnPages, wasAsked } from "./ownPagesLive";
import { closeTab, openTab, useTabs, type Tab } from "./tabs";
import { openAside } from "./tabsBehind";
import { useWorkspaces } from "./workspaces";

/** Tabs open, close and change name several at a time. */
const SAY_MS = 50;

/** What crewd and main call a page's tab (`browserTab`, tabs.ts). */
const TAB = "browser:";
const idOf = (tab: string) => tab.slice(TAB.length);

/** Every page an agent could use, and where: not a private one, nor a file of this computer's, nor one that went nowhere yet. And the workspaces there are. */
export function pagesForAgents(): ShownPages {
  const saved = usePages.getState();
  const pages = Object.entries(useTabs.getState().strips).flatMap(([context, { middle, right }]) =>
    [...middle.tabs, ...right.tabs].flatMap((tab): ShownPages["pages"] => {
      const page = tab.kind === "browser" && !tab.private ? saved[tab.pageId] : undefined;
      return page && !page.private && isWebUrl(page.url) ? [{ pageId: tab.key, context, url: page.url, title: page.title }] : [];
    }),
  );
  return { pages, workspaces: useWorkspaces.getState().list.map(({ id }) => id) };
}

/** What it answers says all of them again: main starts with none each time. */
function sayPages(host: BrowserHost) {
  let said = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const say = () => {
    timer = undefined;
    const pages = pagesForAgents();
    const now = JSON.stringify(pages);
    if (now === said) return;
    said = now;
    host.setPages?.(pages);
  };
  const soon = () => void (timer ??= setTimeout(say, SAY_MS));
  useTabs.subscribe((now, before) => now.strips !== before.strips && soon());
  usePages.subscribe(soon);
  useWorkspaces.subscribe((now, before) => now.list !== before.list && soon());
  return () => {
    said = "";
    say();
  };
}

/** The pages agents hold stay loaded, whatever the memory. One that is not loaded waits for them to ask: it may be what took the window down. */
function pinHeld() {
  const holds = useHolds.getState();
  for (const id of useLoaded.getState().ids) pin(id, "driven", holds[id] !== undefined);
}

function hearAgents({ holds, reloads, asks, nos, leaves }: AgentsSay) {
  const before = useHolds.getState();
  const now = Object.fromEntries(holds.map((hold) => [idOf(hold.tab), hold]));
  for (const id of Object.keys(before)) if (now[id]?.sessionId !== before[id]!.sessionId) dropHand(id);
  useHolds.setState(now, true);
  useLeftRunning.setState(Object.fromEntries(reloads.map((left) => [idOf(left.tab), left])), true);
  hearLeave(asks, nos, leaves);
  pinHeld();
}

/** An agent's call wants a page that is not loaded, or that is not here yet. */
function mount(host: BrowserHost, { tab, context, url, machine, open }: MountRequest) {
  const id = idOf(tab);
  if (usePages.getState()[id] && whereIs(id)) {
    const { contents } = liveOf(useLive.getState(), id);
    // Main may have lost track of one that is up.
    if (contents !== null) host.reportGuest(tab, contents);
    else load(id);
  } else if (open && isWebUrl(url)) {
    const named = context.split("@")[0]!;
    const workspaceId = newIdOf(named) ?? named;
    if (!useWorkspaces.getState().list.some((row) => row.id === workspaceId)) return;
    const put = wasAsked(url) ? (made: Tab) => openTab(workspaceId, made, "right") : (made: Tab) => openAside(workspaceId, made);
    openBrowser(workspaceId, { id, url, envId: machine, put });
    load(id);
  }
}

/** An agent is done with a tab it opened. */
function close(host: BrowserHost, { id, tab }: CloseTabRequest) {
  const at = whereIs(idOf(tab));
  if (at) closeTab(at.workspaceId, at.side, tab);
  host.answerCloseTab?.({ id, outcome: at ? "closed" : "gone" });
}

/** Once for as long as the window is up: what main says of a page an agent left a script in is heard also after they were turned off. */
function hear(host: BrowserHost) {
  const keys = keepFocus((page) => isDriven(page.closest<HTMLElement>("[data-page]")?.dataset.page ?? ""));
  host.onAgents?.((say) => {
    hearAgents(say);
    keys.look();
  });
  useLoaded.subscribe((now, before) => now.ids !== before.ids && pinHeld());
  host.onMount((request) => mount(host, request));
  host.onCloseTab?.((request) => close(host, request));
  host.onAgentInput(({ webContentsId, at, press }: AgentInput) => {
    keys.watch();
    const id = pageOf(webContentsId);
    if (id && at) moveHand(id, at, press);
  });
  host.onAgentDoing?.(({ webContentsId, does, what }: AgentDoing) => {
    const id = pageOf(webContentsId);
    if (id) tellHand(id, does && { does, what });
  });
  // A machine's `localhost` has its name here before any page of it is open.
  startBrowserMachines();
  startAccess();
  startOwnPages();
  return sayPages(host);
}

let sayAll: (() => void) | undefined;
let wanted = false;
/** Whether main lets them in: it may need to see the person press. */
export async function startBrowserAgents(): Promise<boolean> {
  const host = browserHost()!;
  sayAll ??= hear(host);
  wanted = true;
  const isIn = await host.ready();
  // They may have been turned off meanwhile.
  if (!wanted) return true;
  runFeeds(isIn);
  if (isIn) sayAll();
  return isIn;
}

/** Main stops all of them, wherever they are. */
export function stopBrowserAgents() {
  wanted = false;
  browserHost()!.unready();
  runFeeds(false);
}
