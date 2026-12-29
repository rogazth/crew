/**
 * Agents driving pages, put together: the tools, the tab → guest registry
 * they drive through, and the links that bring calls in, one to the window's
 * own crewd and one to each machine in the address book.
 */

import { execFileSync } from "node:child_process";
import os from "node:os";
import { app, BrowserWindow, ipcMain, nativeImage, powerMonitor, type WebContents } from "electron";
import { createAgentTools, type AgentTools, type Content } from "./agent-tools";
import { aliasOf } from "./aliases";
import { importSiteCookies } from "./cookies";
import { guardClipboard } from "./clipboard-guard";
import { createGuard, type Guard } from "./guard";
import { closeAgentPopups, closePopupsReached, hasPopupsReached, isAppWindow, isNear, isTyped, noticeOnPage, pageOfFrame, pageSession, setAgentRules, shutPage, wasPosted } from "./guests";
import type { DaemonInfo, HostLink } from "./host-link";
import { startMachineHosts, type Machine, type ShownPage } from "./machine-hosts";
import { createScripts } from "./scripts";
import { guestOf, hasGuest, isLocked, pageNow, releaseUnleased, tabDriver, tabOfGuest, usedAt } from "./tab-guests";
import { presses } from "./user-press";
import { originOf } from "../../src/lib/browser/permissions";
import { CHANNELS, partitionFor, type ExpectedPage, type GivenLeave, type HoldAct, type RefusedLeave, type ShownPages } from "../../src/lib/browser/bridge";

/** The Mac's name as its owner set it, for a machine with more than one Mac to tell them apart. */
function macName(): string {
  if (process.platform === "darwin") {
    try {
      const name = execFileSync("scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 2000 }).trim();
      if (name) return name;
    } catch {
      // Falls back to the host name.
    }
  }
  return os.hostname().replace(/\.local$/, "");
}

const JPEG_QUALITY = 80;

/** A screenshot crosses the network as JPEG when that is smaller: a page's PNG is often megabytes. */
function smallerImages(result: Content[]): Content[] {
  return result.map((block) => {
    if (block.type !== "image" || block.mimeType !== "image/png") return block;
    const image = nativeImage.createFromBuffer(Buffer.from(block.data, "base64"));
    if (image.isEmpty()) return block;
    const jpeg = image.toJPEG(JPEG_QUALITY).toString("base64");
    return jpeg.length < block.data.length ? { type: "image", data: jpeg, mimeType: "image/jpeg" } : block;
  });
}

type Hosts = {
  /** The window's own crewd: where it is now. */
  info: () => DaemonInfo | null;
  /** The machines to be a host of. */
  machines: () => Promise<Machine[]>;
  /** Called with a function that dials the address book again. */
  onMachinesChanged: (refresh: () => void) => void;
};

const ACTS: readonly HoldAct[] = ["take", "back", "stop", "reload", "keep"];
/** `browser:<uuid>`, as the window names a page's tab. */
const TAB = /^browser:[A-Za-z0-9-]{1,64}$/;

const isPage = (value: unknown): value is ShownPage => {
  const { pageId, context, url, title } = (value ?? {}) as Partial<ShownPage>;
  return typeof pageId === "string" && TAB.test(pageId) && typeof context === "string" && typeof url === "string" && typeof title === "string";
};

/** How long after a page was an agent's, or after a press of the person's in it, a copy is still for that. */
const COPIED_MS = 1000;

/** A yes counts as the person presses it: the press got to the window this long before at most. */
const YES_MS = 2000;

function givenLeave(value: unknown): GivenLeave | null {
  const { machine, sessionId, workspaceId, url, tab, any, signsIn } = (value ?? {}) as Partial<GivenLeave>;
  if (typeof machine !== "string" || typeof sessionId !== "string" || typeof workspaceId !== "string" || typeof url !== "string") return null;
  return { machine, sessionId, workspaceId, url, tab: typeof tab === "string" ? tab : null, any: any === true, signsIn: signsIn === true };
}

const words = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 10_000 && value.every((one) => typeof one === "string");

function refusedLeave(value: unknown): RefusedLeave | null {
  const { machine, workspaceId, url, signsIn, kin } = (value ?? {}) as Partial<RefusedLeave>;
  if (typeof machine !== "string" || typeof workspaceId !== "string" || typeof url !== "string" || !words(kin)) return null;
  return { machine, workspaceId, url, signsIn: signsIn === true, kin };
}

type Running = { setPages: (shown: ShownPages) => void; stop: () => void };

/**
 * Lets agents use the window's browser from when the window says they may (`CHANNELS.ready`) until it says they may not or that page of it goes.
 * Once it said not, they are let in again only as the person presses there.
 * Nothing here dials any crewd before that. Only the app's own window is heard: neither a page nor one of its popups. And
 * what gives an agent anything is heard only as the person presses there: nothing a crewd sends the window, nor a page in
 * it, says yes for them.
 */
export function offerBrowser(hosts: Hosts): { stop(): void } {
  let running: Running | null = null;
  let turnedOff = false;
  let say = () => {};
  let tell: Tell = () => Promise.reject(new Error("Not connected"));
  let sayPages = () => {};
  const tools = createAgentTools({
    ...tabDriver(),
    // Always the saved session: an agent's handed-over page never opens incognito.
    importCookies: (url, cookies) => importSiteCookies(pageSession, partitionFor(false), url, cookies),
    notice: (page, url, text) => noticeOnPage(page.id, originOf(url) ?? url, text),
    // What the person has on the clipboard is known before an agent does anything.
    before: () => clip.look(),
  });
  // What the person said stands also while no page of the window is there to say more.
  const guard = createGuard({
    whereIs: pageNow,
    usedAt,
    aliasOf,
    isNear,
    end: (tab, why) => tools.stopTab(tab, why),
    tell: (machine, method, params) => tell(machine, method, params),
    closePopups: closeAgentPopups,
    scripts: (changed) => createScripts({ guestOf, isTyped, wasPosted, hasPopups: hasPopupsReached, closePopups: closePopupsReached, shut: shutPage, changed }),
    onHolds: (list) => {
      const locked = list.flatMap(({ tab, acting, control }) => (acting && !control ? [tab] : []));
      const taken = list.flatMap(({ tab, control }) => (control ? [tab] : []));
      for (const tab of releaseUnleased(new Set(list.map(({ tab }) => tab)), new Set(taken), new Set(locked))) tools.forgetTab(tab);
    },
    changed: () => {
      say();
      sayPages();
      lookAfter();
    },
  });

  /** The pages an agent has now, or left a script in, and those that were until a moment ago: a copy may be heard of after. */
  const theirs = new Map<number, { until: number; tab: string }>();
  const isTheirs = (tab: string) => {
    const guest = guestOf(tab);
    // Out of the agent's hands, what follows a press of the person's is their doing.
    return guest !== null && (isLocked(guest) || Date.now() - usedAt(tab) > COPIED_MS);
  };
  const clip = guardClipboard((token) => {
    const page = pageOfFrame(token);
    const known = page === undefined ? undefined : theirs.get(page);
    return known !== undefined && known.until > Date.now() && (guestOf(known.tab)?.id !== page || isTheirs(known.tab));
  });
  const lookAfter = () => {
    const { holds } = guard.say();
    const tabs = new Set([...guard.scripted(), ...holds.flatMap(({ tab, acting }) => (acting ? [tab] : []))]);
    const now = Date.now();
    for (const [page, { until }] of theirs) if (until < now) theirs.delete(page);
    for (const tab of tabs) if (isTheirs(tab)) theirs.set(guestOf(tab)!.id, { until: now + COPIED_MS, tab });
    clip.watch(tabs.size > 0 || theirs.size > 0);
    clearTimeout(again);
    if (tabs.size > 0 || theirs.size > 0) again = setTimeout(lookAfter, COPIED_MS / 2);
  };
  let again: ReturnType<typeof setTimeout> | undefined;

  const ofPage = <T,>(act: (tab: string, what: T) => boolean, none: boolean) => (page: WebContents, what: T) => {
    const tab = tabOfGuest(page);
    return tab === null ? none : act(tab, what);
  };
  setAgentRules({
    goes: (page, url, onAsk) => {
      const tab = tabOfGuest(page);
      return tab === null || guard.goes(tab, url, onAsk);
    },
    mayUse: ofPage(guard.mayUse, true),
    hasScript: (page) => ofPage(guard.hasScript, false)(page, undefined),
    strangerTo: (page, reached) => {
      const tab = tabOfGuest(page);
      return tab === null ? null : guard.strangerTo(tab, reached);
    },
    strays: ofPage(guard.strays, false),
  });

  let shut = () => {};
  ipcMain.handle(CHANNELS.ready, ({ sender }) => {
    if (!isAppWindow(sender) || (!running && turnedOff && !presses.take(sender, YES_MS))) return false;
    if (running) return true;
    turnedOff = false;
    let said = "";
    const hosting = startHosting(hosts, guard, tools, clip.look);
    const mine = (running = hosting);
    ({ tell, sayPages } = hosting);
    say = () => {
      const now = guard.say();
      const body = JSON.stringify(now);
      if (body === said || sender.isDestroyed()) return;
      said = body;
      sender.send(CHANNELS.agents, now);
    };
    say();
    const stop = () => {
      sayPages = () => {};
      mine.stop();
      running = null;
      sender.off("did-start-navigation", goes);
      sender.off("render-process-gone", end);
      sender.off("destroyed", end);
    };
    shut = () => {
      if (running !== mine) return;
      guard.shut();
      say();
      // It is still told of the pages that wait to load again.
      stop();
    };
    const end = () => {
      if (running !== mine) return;
      say = () => {};
      stop();
      guard.clear();
    };
    const goes = ({ isMainFrame, isSameDocument }: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (isMainFrame && !isSameDocument) end();
    };
    // A window that loads again says it again, if it is still so.
    sender.on("did-start-navigation", goes);
    sender.on("render-process-gone", end);
    sender.on("destroyed", end);
    return true;
  });
  // It only takes away, so it needs no press.
  ipcMain.on(CHANNELS.unready, ({ sender }) => {
    if (!isAppWindow(sender)) return;
    turnedOff = true;
    shut();
  });

  ipcMain.on(CHANNELS.pages, ({ sender }, shown: unknown) => {
    const { pages, workspaces } = (shown ?? {}) as Partial<ShownPages>;
    if (!isAppWindow(sender) || !Array.isArray(pages) || !Array.isArray(workspaces)) return;
    running?.setPages({ pages: pages.filter(isPage), workspaces: workspaces.filter((id) => typeof id === "string") });
  });
  const pressed = (sender: WebContents) => running !== null && isAppWindow(sender) && presses.take(sender, YES_MS);
  /** What takes something from an agent needs no press. */
  ipcMain.handle(CHANNELS.hold, ({ sender }, tab: unknown, act: unknown) => {
    if (!isAppWindow(sender) || typeof tab !== "string" || !ACTS.includes(act as HoldAct)) return false;
    return (act !== "back" || pressed(sender)) && guard.act(tab, act as HoldAct);
  });
  ipcMain.handle(CHANNELS.revoke, ({ sender }, machine: unknown, sessionId: unknown) => {
    if (isAppWindow(sender) && typeof machine === "string" && typeof sessionId === "string") guard.revoke(machine, sessionId);
  });
  ipcMain.handle(CHANNELS.forgetLeave, ({ sender }, machine: unknown, sessionId: unknown) => {
    if (isAppWindow(sender) && typeof machine === "string" && typeof sessionId === "string") guard.forgetLeave(machine, sessionId);
  });
  ipcMain.handle(CHANNELS.allow, ({ sender }, value: unknown) => {
    const given = givenLeave(value);
    return given !== null && pressed(sender) && guard.allow(given);
  });
  ipcMain.handle(CHANNELS.refuse, ({ sender }, value: unknown) => {
    const no = refusedLeave(value);
    if (no && isAppWindow(sender)) guard.refuse(no);
  });
  ipcMain.on(CHANNELS.wrote, ({ sender }, machine: unknown, sessions: unknown) => {
    if (isAppWindow(sender) && typeof machine === "string" && words(sessions)) guard.wrote(machine, new Set(sessions));
  });
  ipcMain.handle(CHANNELS.answerLeave, ({ sender }, id: unknown, answer: unknown) => {
    if (typeof id !== "string") return false;
    if (answer === "allow" || answer === "any") return pressed(sender) && guard.answer(id, answer);
    return isAppWindow(sender) && (answer === "deny" || answer === "unknown") && guard.answer(id, answer);
  });
  ipcMain.handle(CHANNELS.expect, ({ sender }, page: unknown) => {
    const { machine, url } = (page ?? {}) as Partial<ExpectedPage>;
    if (typeof machine !== "string" || typeof url !== "string" || !pressed(sender)) return false;
    guard.expect(machine, url);
    return true;
  });
  return { stop: () => running?.stop() };
}

type Tell = (machine: string, method: string, params: object) => Promise<unknown>;

function startHosting({ info, machines, onMachinesChanged }: Hosts, guard: Guard, tools: AgentTools, look: () => Promise<void>) {
  const tellFocus = (link: HostLink) => {
    if (BrowserWindow.getFocusedWindow() !== null) void link.request("browser_host_focus").catch(() => {});
  };
  const all = startMachineHosts({
    tools,
    hello: { name: macName(), acks: true, guards: true },
    local: info,
    machines,
    live: hasGuest,
    guard,
    look,
    shrink: smallerImages,
    onReady: tellFocus,
  });
  onMachinesChanged(all.refresh);

  // The user is at this Mac: an agent's next tab opens here.
  const onFocus = () => {
    for (const link of all.links()) void link.request("browser_host_focus").catch(() => {});
  };
  app.on("browser-window-focus", onFocus);
  // A sleeping Mac keeps its sockets open; closed first, every machine knows at once that it went.
  powerMonitor.on("suspend", all.pause);
  powerMonitor.on("resume", all.redial);

  return {
    setPages: all.setPages,
    sayPages: all.sayPages,
    tell: all.tell as Tell,
    stop: () => {
      app.off("browser-window-focus", onFocus);
      powerMonitor.off("suspend", all.pause);
      powerMonitor.off("resume", all.redial);
      onMachinesChanged(() => {});
      all.stop();
    },
  };
}
