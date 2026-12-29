/**
 * The browser tools, run in main where the pages live. crewd has already
 * decided the caller may drive this tab and holds the lease; what is left is
 * doing it: find the tab's current guest (mounting it when cold), talk CDP to
 * it, and answer with MCP content blocks.
 *
 * Calls on one tab run one at a time, so a click never lands in the middle of
 * the snapshot it was chosen from. Calls on different tabs run side by side.
 *
 * Electron stays out of this file: a `Page` is whatever can send CDP and
 * steer a guest, so the rules here are tested against a fake.
 */

import type { BrowserCaller } from "../../src/lib/protocol";
import type { AgentDeed } from "../../src/lib/browser/bridge";
import type { Place } from "../../src/lib/browser/site";
import { documentsOf, elsewhere, MOVED, type Doc, type Documents, type May } from "./document";
import { formatAxTree, parseUid, type AXNode, type UidTarget } from "./ax-snapshot";
import { parseChord, STROKES_SCRIPT, typingStrokes, type Stroke } from "./press";

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** `machine`: the one the agent is on, for a tab it opens. */
export type PageRef = { context: string; url: string; title: string; machine?: string };

export type BrowserCall = {
  callId: number;
  tab: string;
  tool: string;
  args: Record<string, unknown>;
  page?: PageRef;
  /** Epoch ms past which crewd has told the caller the call failed. */
  deadline?: number;
  /** The budget as sent, which main counts from when the call got here: another machine's clock is not this one's. */
  timeoutMs?: number;
  /** The session it is for, as its crewd says. An older one says nothing. */
  caller?: BrowserCaller;
  /** Whether it may be done in a document that is there, asked at each step: a page goes elsewhere by itself. Main's own (guard.ts), never a crewd's. */
  may?: (place: Place) => boolean;
  /** Why it may not run after all, in words for the agent: asked with nothing waited for between that and each step. Main's own too. */
  stands?: () => string | null;
};

/** One live guest, as the tools need it. */
export interface Page {
  /** Its webContents id: a revived tab gets a new one, and its uids die with the old. */
  readonly id: number;
  /** Rejects with "<method> timed out" past `timeoutMs`, so one stuck command never wedges the tab. */
  send<T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  /** What the guest last drew, as base64 PNG, through Electron rather than CDP; null when it has nothing. */
  capture(): Promise<string | null>;
  /** The document that is there, as the browser last heard, whatever is on its way. */
  at(): Place;
  url(): string;
  title(): string;
  loadURL(url: string): Promise<void>;
  back(): boolean;
  forward(): boolean;
  reload(): void;
  /** Whether the page was asked to leave and stayed, for its unsaved changes, since this was last asked. */
  takeStayed?(): boolean;
  /** Resolves once the page stops loading, or at the timeout. */
  waitForLoad(timeoutMs: number): Promise<void>;
  /** Whether a main-frame navigation starts within `ms`. */
  navigates(ms: number): Promise<boolean>;
  /** Console lines and requests seen since the debugger attached, of the documents and frames `may` lets by. */
  consoleLog(may: May): readonly string[];
  networkLog(may: May): readonly string[];
  /** Where the page is going, while that waits for the person's leave. */
  heldTo?(): string | null;
  /** Resolves once the page is on its way nowhere: no other document comes up under a press. */
  rests?(): Promise<void>;
  /** Does `work` with the frames of other sites drawn empty, and fails rather than show one of them. */
  apart?<T>(may: May, work: () => Promise<T>): Promise<T>;
  /**
   * An agent is about to act at `at`, which the window shows. A real mouse
   * press hands the page the window's keyboard, even a page in a tab nobody
   * is looking at; the window gives it back to wherever the person had it.
   */
  aim?(at: { x: number; y: number } | null, press: boolean): void;
  /** What a call does here now, for the person who watches; null once it is over. It is only shown: it takes no time, and nothing that fails in it fails a call. */
  tells?(does: AgentDeed | null, what: string | null): void;
  /** Puts files in a file field: their names and what is in them, in base64. */
  attach?(objectId: string, files: readonly GivenFile[]): Promise<void>;
  /** Takes a picture with what the page shows of other sites, by the person's sign-ins there, painted over. `full`: it is of the whole page. */
  covered(may: May, full: boolean, take: () => Promise<string | null>): Promise<Covered>;
  /** What the page did besides since this was last asked, for the agent to hear: it asked for a file, or sent one. */
  takeNotes?(): string[];
}

/** A picture of a page. `count`: how many of those the page shows were painted over, of which `sites`. */
export type Covered = { data: string | null; sites: string[]; count: number };

export type GivenFile = { name: string; data: string };

export type Driver = {
  /** The tab's live page, mounting the tab first when it is cold or its workspace is not open. */
  page(tab: string, ref: PageRef | undefined): Promise<Page>;
  /** Adds a new tab to the window and resolves with its page once it attaches. */
  open(tab: string, ref: PageRef): Promise<Page>;
  /**
   * Closes the tab in the window's strip, the way the person closing it
   * does. "gone": the window holds no such tab.
   */
  close(tab: string, ref: PageRef | undefined): Promise<"closed" | "gone">;
  /**
   * A page handed over from an agent's own browser brings its site's
   * cookies: into the person's saved session (never an incognito one), so
   * the page opens signed in where the agent was. `kept`: the person has some
   * of that site, and theirs are the ones there are.
   */
  importCookies?(url: string, cookies: unknown): Promise<{ kept: boolean }>;
  /** A line over the page the person may read and close, answering nothing. */
  notice?(page: Page, url: string, text: string): void;
  /** What has to be over before a call does anything. */
  before?(): Promise<void>;
  isMac: boolean;
  now(): number;
};

const LOAD_WAIT_MS = 30_000;
/** A click that starts a navigation is answered once the new page has loaded, up to this. */
const SETTLE_MS = 10_000;
const EVAL_MAX = 20_000;
const FULL_PAGE_MAX = 16_384;
/** A guest that is not being drawn never answers a screenshot; this long is enough for one that is. */
const SCREENSHOT_MS = 8000;

/** Two frames of the page's own, or a moment when it is not being drawn. */
const DRAWN = "function () { return Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))), new Promise((done) => setTimeout(done, 400))]); }";

/** The last snapshot of a tab: its uids name nodes of that `document` alone. */
type TabState = { pageId: number; document: string | undefined; uids: Map<string, UidTarget> };

const text = (body: string): Content[] => [{ type: "text", text: body }];

function str(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  return typeof value === "string" ? value : "";
}

/**
 * Whether `work` settles within `ms`; a rejection before then still throws.
 * Past it the work carries on unwatched, so the tab's next call does not
 * wait behind something that may never finish.
 */
async function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
  try {
    return await Promise.race([work.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** CDP's own words for a node that went away, turned into what to do about it. */
function nodeError(error: unknown, label: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/No node|Could not find node|does not belong|not found/i.test(message)) {
    return new Error(`${label} is no longer in the page. Take a new snapshot.`);
  }
  if (/box model/i.test(message)) {
    return new Error(`${label} is not visible, so it cannot be clicked. Take a new snapshot, or scroll to it.`);
  }
  return new Error(message);
}

/** Why a page stayed where it was, as the agent that asked it to leave reads it. */
export const UNSAVED =
  "The page has unsaved changes, and this tab is the user's, so Crew did not leave it. Ask them to save or discard the changes, or open another tab.";

/**
 * Text as it is compared: a page draws it in capitals or breaks it in lines for
 * its looks, and whoever waits for it read it another way.
 */
const plain = (body: string) => body.replace(/\s+/g, " ").trim().toLowerCase();

/** Where the page is, as far as the agent may know. */
const whereNow = (page: Page, may: May, named = false): string => {
  const to = page.heldTo?.();
  const at = may(page.at()) ? `${to ? "Still" : "Now"} at ${page.url()}${named ? ` — "${page.title()}"` : ""}` : elsewhere(page.at());
  return to ? `${at} It is going to ${to}, which the user has not let you use: they are asked, and it waits for their answer.` : at;
};

/** What a call that was stopped rejects with: the lease went, or crewd took the call back. */
export class Aborted extends Error {}

/** The tab was taken from the agent while the call ran or waited: what is said back. */
export const STOPPED = "Stopped: the user took this tab back. Nothing more was done to it.";
export const CANCELLED = "Cancelled: crewd took the call back. Nothing more was done to the tab.";

function reasonOf(signal: AbortSignal): Aborted {
  return signal.reason instanceof Aborted ? signal.reason : new Aborted(STOPPED);
}

function stillStands(signal: AbortSignal, stands: BrowserCall["stands"]): void {
  if (signal.aborted) throw reasonOf(signal);
  const why = stands?.();
  if (why) throw new Aborted(why);
}

/** `work`, or the abort's error as soon as `signal` fires: a stuck wait never outlives a stop. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(reasonOf(signal));
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(reasonOf(signal));
    signal.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      },
    );
  });
}

/**
 * The page as a stopped call sees it: every step checks first, so nothing
 * that comes after the stop reaches the page (the second half of a click, a
 * late key), and every wait ends with it. A step already sent is not called back.
 */
function guarded(page: Page, signal: AbortSignal, may: May, stands: BrowserCall["stands"]): Page {
  const check = () => stillStands(signal, stands);
  /** What names no document (document.ts) goes by the one the browser last heard of. */
  const there = () => {
    check();
    if (!may(page.at())) throw new Error(elsewhere(page.at()));
  };
  return {
    id: page.id,
    send: (method, params, timeoutMs) => {
      check();
      return abortable(page.send(method, params, timeoutMs), signal);
    },
    capture: () => {
      check();
      return abortable(page.capture(), signal);
    },
    at: () => page.at(),
    url: () => page.url(),
    title: () => page.title(),
    loadURL: (url) => {
      check();
      return abortable(page.loadURL(url), signal);
    },
    back: () => {
      there();
      return page.back();
    },
    forward: () => {
      there();
      return page.forward();
    },
    reload: () => {
      there();
      page.reload();
    },
    ...(page.takeStayed ? { takeStayed: () => page.takeStayed?.() ?? false } : {}),
    waitForLoad: (ms) => abortable(page.waitForLoad(ms), signal),
    navigates: (ms) => abortable(page.navigates(ms), signal),
    consoleLog: () => (there(), page.consoleLog(may)),
    networkLog: () => (there(), page.networkLog(may)),
    ...(page.aim ? { aim: (at, press) => (there(), page.aim?.(at, press)) } : {}),
    tells: (does, what) => {
      try {
        // A page it has no leave for has nothing to say. That it is over is said wherever it is.
        if (does === null || (!signal.aborted && may(page.at()))) page.tells?.(does, what);
      } catch {
        // The window goes: nobody watches.
      }
    },
    ...(page.attach ? { attach: (objectId, files) => (check(), abortable(page.attach!(objectId, files), signal)) } : {}),
    ...(page.heldTo ? { heldTo: () => page.heldTo?.() ?? null } : {}),
    ...(page.rests ? { rests: () => abortable(page.rests!(), signal) } : {}),
    covered: (may, full, take) => abortable(page.covered(may, full, take), signal),
    ...(page.apart ? { apart: (may, work) => abortable(page.apart!(may, work), signal) } : {}),
    ...(page.takeNotes ? { takeNotes: () => page.takeNotes?.() ?? [] } : {}),
  };
}

/** What nothing is drawn for, or what turns the words around it. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu;
const NAME_MAX = 80;
/** What a person writes in: what is in one is never taken for its name. */
const FIELDS = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

/** The element's name out of what the last snapshot called it, which are the page's own words. */
function nameIn(label: string, roles?: ReadonlySet<string>): string | null {
  const [, role, name] = /^(\S+) "(.*)"$/s.exec(label) ?? [];
  if (!role || !name || (roles && !roles.has(role))) return null;
  return [...name.replace(UNSEEN, " ").trim()].slice(0, NAME_MAX).join("") || null;
}

/** What each tool does. One that is not here says it itself, or nothing. */
const DEEDS: Readonly<Record<string, AgentDeed>> = {
  browser_snapshot: "read",
  browser_console: "read",
  browser_network: "read",
  browser_screenshot: "look",
  browser_wait_for: "wait",
  browser_click: "click",
  browser_hover: "point",
  browser_fill: "type",
  browser_type: "type",
  browser_attach: "attach",
  browser_evaluate: "script",
};
const GOES = new Set<AgentDeed>(["back", "forward", "reload"]);
const deedOf = (tool: string, args: Record<string, unknown>): AgentDeed | null => {
  if (tool !== "browser_navigate") return DEEDS[tool] ?? null;
  return !args.url && GOES.has(args.action as AgentDeed) ? (args.action as AgentDeed) : "go";
};
/** A letter may be one of a password's, typed one by one: only a key with a name is named. */
const keyDeed = ({ key, text: typed }: Stroke): [AgentDeed, string | null] => {
  if (key === "PageDown" || key === "PageUp") return ["scroll", null];
  if (key.length > 1) return ["key", key];
  return [typed === undefined ? "key" : "type", null];
};

const stayed = (page: Page) => new Error(`${UNSAVED} Still at ${page.url()}`);

export function createAgentTools(driver: Driver) {
  const queues = new Map<string, Promise<unknown>>();
  const tabs = new Map<string, TabState>();
  /** Each tab's calls, running or queued, so losing the tab stops them all. */
  const live = new Map<string, Set<AbortController>>();
  /** Each call by the connection it came on and its id, so crewd can take one back. */
  const byCall = new Map<string, AbortController>();
  let snapshots = 0;

  /** Chains `work` after whatever this tab is already doing. */
  function serialize<T>(tab: string, work: () => Promise<T>): Promise<T> {
    const before = queues.get(tab) ?? Promise.resolve();
    const run = before.catch(() => {}).then(work);
    const tail = run.catch(() => {});
    queues.set(tab, tail);
    void tail.then(() => {
      if (queues.get(tab) === tail) queues.delete(tab);
    });
    return run;
  }

  async function target(tab: string, page: Page, doc: Doc, uid: string): Promise<UidTarget> {
    const state = tabs.get(tab);
    if (!uid.trim()) throw new Error("uid is required: take a browser_snapshot and pass one of its uids.");
    if (!parseUid(uid)) throw new Error(`"${uid}" is not a uid. They look like 3_12 and come from browser_snapshot.`);
    const found = state?.pageId === page.id ? state.uids.get(uid.trim()) : undefined;
    if (!state || !found) throw new Error(`There is no uid ${uid} in the last snapshot. Take a new snapshot.`);
    // In another document the same number is another element, or none.
    if (doc.loader !== state.document) throw new Error(`${found.label} was on the page before this one. Take a new snapshot.`);
    return found;
  }

  /** The element a uid names, in the document that is there. */
  async function element(tab: string, page: Page, docs: Documents, uid: string) {
    const doc = await docs.enter();
    const { label, backendNodeId } = await target(tab, page, doc, uid);
    const objectId = await docs.node(doc, backendNodeId).catch((error: unknown) => {
      throw nodeError(error, label);
    });
    return { doc, label, objectId };
  }

  async function center(page: Page, { objectId, label }: { objectId: string; label: string }): Promise<{ x: number; y: number }> {
    try {
      await page.send("DOM.scrollIntoViewIfNeeded", { objectId });
      const { model } = await page.send<{ model: { content: number[] } }>("DOM.getBoxModel", { objectId });
      const q = model.content;
      const xs = [q[0]!, q[2]!, q[4]!, q[6]!];
      const ys = [q[1]!, q[3]!, q[5]!, q[7]!];
      return { x: xs.reduce((a, b) => a + b) / 4, y: ys.reduce((a, b) => a + b) / 4 };
    } catch (error) {
      throw nodeError(error, label);
    }
  }

  /** Plays keys inside the page; see press.ts for why not CDP's key events. */
  async function strokes(docs: Documents, list: Stroke[]): Promise<string> {
    const { self } = await docs.enter();
    const out = await docs.callOn(self, `function (list) { return (${STROKES_SCRIPT})(list); }`, [list], { userGesture: true });
    if (out.exceptionDetails) throw new Error(`The page refused the keys: ${out.exceptionDetails.text}`);
    return typeof out.result.value === "string" ? out.result.value : "";
  }

  /** Where the page stands after an action that may have navigated it. */
  async function settle(page: Page, may: May): Promise<string> {
    if (await page.navigates(200)) await page.waitForLoad(SETTLE_MS);
    return whereNow(page, may);
  }

  /** The page's own document: what a frame shows is in none of it. */
  async function snapshot(tab: string, page: Page, docs: Documents): Promise<Content[]> {
    const doc = await docs.enter();
    const document = doc.loader;
    const { nodes } = await docs.read(doc, () => page.send<{ nodes: AXNode[] }>("Accessibility.getFullAXTree"));
    snapshots += 1;
    const last = tabs.get(tab);
    const before = last?.pageId === page.id && last.document === document ? last.uids : undefined;
    const { text: body, uids } = formatAxTree(nodes, snapshots, before);
    tabs.set(tab, { pageId: page.id, document, uids });
    return text(body || "The page is empty.");
  }

  async function click(tab: string, page: Page, docs: Documents, args: Record<string, unknown>, may: May): Promise<Content[]> {
    // A press goes to whatever is there. Nothing comes up by itself on a page an agent has, but for what was on its way before.
    await page.rests?.();
    const node = await element(tab, page, docs, str(args, "uid"));
    const at = await center(page, node);
    await docs.still(node.doc);
    // The person cannot reach a page while an agent holds it (the window covers it and keeps the keyboard), so nothing waits on them.
    page.tells?.("click", nameIn(node.label));
    page.aim?.(at, true);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: 1 });
    return text(`Clicked ${node.label}. ${await settle(page, may)}`);
  }

  async function hover(tab: string, page: Page, docs: Documents, args: Record<string, unknown>): Promise<Content[]> {
    await page.rests?.();
    const node = await element(tab, page, docs, str(args, "uid"));
    const at = await center(page, node);
    await docs.still(node.doc);
    page.tells?.("point", nameIn(node.label));
    page.aim?.(at, false);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    return text(`Hovering over ${node.label}.`);
  }

  async function fill(tab: string, page: Page, docs: Documents, args: Record<string, unknown>): Promise<Content[]> {
    const node = await element(tab, page, docs, str(args, "uid"));
    const value = typeof args.value === "string" ? args.value : String(args.value ?? "");
    const field = nameIn(node.label, FIELDS);
    page.tells?.("type", field);
    if (page.aim) {
      // Only to show it: a field that has no place on the page can still be filled.
      const at = await center(page, node).catch(() => null);
      if (at) page.aim(at, false);
    }
    // A select has no text to type into: pick the option by its label or value, as a person would.
    const picked = await docs.callOn(
      node.objectId,
      `function (wanted) {
        if (!(this instanceof HTMLSelectElement)) return null;
        const option = [...this.options].find((o) => o.label === wanted || o.value === wanted || o.text.trim() === wanted.trim());
        if (!option) return { missing: [...this.options].map((o) => o.label) };
        this.value = option.value;
        this.dispatchEvent(new Event("input", { bubbles: true }));
        this.dispatchEvent(new Event("change", { bubbles: true }));
        return { chose: option.label };
      }`,
      [value],
    );
    const outcome = picked.result.value as { missing?: string[]; chose?: string } | null;
    if (outcome?.missing) throw new Error(`${node.label} has no option "${value}". It has: ${outcome.missing.join(", ")}.`);
    if (outcome) page.tells?.("choose", field);
    if (outcome?.chose !== undefined) return text(`Chose "${outcome.chose}" in ${node.label}.`);

    try {
      await page.send("DOM.focus", { objectId: node.objectId });
    } catch (error) {
      throw nodeError(error, node.label);
    }
    // Select what is there and type over it, the way editing does, so the page
    // hears the input events it would from a person. A field the editing
    // commands cannot write (a date, a number) gets its value set directly,
    // through the element's own setter, which frameworks watch.
    const filled = await docs.callOn(
      node.objectId,
      `function (value) {
        const rich = this.isContentEditable;
        if (typeof this.select === "function") this.select();
        else {
          const range = document.createRange();
          range.selectNodeContents(this);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }
        if (value) document.execCommand("insertText", false, value);
        else document.execCommand("delete");
        const read = () => (rich ? this.textContent : this.value);
        if (read() !== value) {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), "value")?.set;
          if (rich) this.textContent = value;
          else if (setter) setter.call(this, value);
          else this.value = value;
          this.dispatchEvent(new Event("input", { bubbles: true }));
        }
        this.dispatchEvent(new Event("change", { bubbles: true }));
        return read();
      }`,
      [value],
      { userGesture: true },
    );
    if (typeof filled.result.value === "string" && filled.result.value !== value) {
      throw new Error(`${node.label} kept "${filled.result.value}"; it may not accept "${value}".`);
    }
    return text(`Filled ${node.label} with "${value}".`);
  }

  async function typeText(docs: Documents, args: Record<string, unknown>): Promise<Content[]> {
    const typed = str(args, "text");
    if (!typed) throw new Error("text is required.");
    const did = await strokes(docs, typingStrokes(typed));
    return text(`Typed ${typed.length} characters${did ? `; the last one ${did}` : ""}.`);
  }

  async function press(page: Page, docs: Documents, args: Record<string, unknown>, may: May): Promise<Content[]> {
    const chord = str(args, "key");
    const stroke = parseChord(chord, driver.isMac);
    page.tells?.(...keyDeed(stroke));
    const did = await strokes(docs, [stroke]);
    return text(`Pressed ${chord}${did ? ` (${did})` : ""}. ${await settle(page, may)}`);
  }

  async function attach(tab: string, page: Page, docs: Documents, args: Record<string, unknown>): Promise<Content[]> {
    const node = await element(tab, page, docs, str(args, "uid"));
    const files = (Array.isArray(args.files) ? args.files : []).filter((file): file is GivenFile => typeof file?.name === "string" && typeof file.data === "string");
    if (files.length === 0 || !page.attach) throw new Error("files is required: paths of files in your workspace.");
    page.tells?.("attach", nameIn(node.label));
    try {
      await page.attach(node.objectId, files);
    } catch (error) {
      throw nodeError(error, node.label);
    }
    page.takeNotes?.();
    return text(`Attached ${files.map(({ name }) => name).join(", ")} to ${node.label}.`);
  }

  async function screenshot(page: Page, docs: Documents, args: Record<string, unknown>, may: May): Promise<Content[]> {
    const doc = await docs.enter();
    const params: Record<string, unknown> = { format: "png" };
    if (args.full_page === true) {
      const metrics = await page.send<{ cssContentSize: { width: number; height: number } }>("Page.getLayoutMetrics");
      const { width, height } = metrics.cssContentSize;
      params.captureBeyondViewport = true;
      params.clip = { x: 0, y: 0, width: Math.ceil(width), height: Math.min(Math.ceil(height), FULL_PAGE_MAX), scale: 1 };
    }
    const picture = async (): Promise<string | null> => {
      try {
        return (await page.send<{ data: string }>("Page.captureScreenshot", params, SCREENSHOT_MS)).data;
      } catch (error) {
        if (!(error instanceof Error && /timed out/.test(error.message))) throw error;
      }
      // CDP waits for a new frame, which a page nobody is drawing never makes; the last one drawn may still be there.
      return page.capture();
    };
    const whole = async (): Promise<Covered> => {
      // What was drawn last may be the page before: this one draws itself first.
      await docs.callOn(doc.self, DRAWN, [], { awaitPromise: true });
      return page.covered(may, args.full_page === true, picture);
    };
    const { data, sites, count } = await docs.read(doc, () => (page.apart ? page.apart(may, whole) : whole()));
    if (data) {
      const left = `${count} ${count === 1 ? "picture is" : "pictures are"} painted grey: the page shows them with the user's sign-in${sites.length > 0 ? ` on ${sites.join(", ")}` : ""}, or they may be of another site. Going to a site with browser_navigate asks the user for it.`;
      return [{ type: "image", data, mimeType: "image/png" }, ...(count > 0 ? text(left) : [])];
    }
    throw new Error(
      "The tab is not being drawn right now (Crew's window is hidden or minimized, or a page like Settings covers the tabs), so there is nothing to capture. browser_snapshot still reads it.",
    );
  }

  /** Until the text is on the page or, with `gone`, until it no longer is. */
  async function waitFor(docs: Documents, args: Record<string, unknown>): Promise<Content[]> {
    const wanted = str(args, "text");
    const gone = args.gone === true;
    const sought = plain(wanted);
    const seconds = typeof args.timeout_s === "number" ? args.timeout_s : 10;
    const deadline = driver.now() + seconds * 1000;
    for (;;) {
      const { self } = await docs.enter();
      // It may be going on to the next page as it is read, which is looked at then.
      const { result } = await docs.callOn(self, "function () { return document.body ? document.body.innerText : null; }").catch((error: unknown) => {
        if (error instanceof Error && error.message === MOVED) return { result: { value: null } };
        throw error;
      });
      // A page between two documents has no body, which is not the text having gone.
      if (typeof result.value === "string" && plain(result.value).includes(sought) !== gone) {
        return text(gone ? `"${wanted}" is no longer on the page.` : `"${wanted}" is on the page.`);
      }
      if (driver.now() >= deadline) {
        throw new Error(`"${wanted}" ${gone ? "did not go away" : "did not appear"} within ${seconds} s.`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  async function evaluate(docs: Documents, args: Record<string, unknown>): Promise<Content[]> {
    const expression = str(args, "expression");
    if (!expression.trim()) throw new Error("expression is required.");
    const out = await docs.run(await docs.enter(), expression);
    if (out.exceptionDetails) {
      throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text);
    }
    const { result } = out;
    const body =
      result.type === "undefined"
        ? "undefined"
        : "value" in result
          ? JSON.stringify(result.value, null, 2) ?? String(result.value)
          : (result.description ?? String(result.type));
    return text(body.length > EVAL_MAX ? `${body.slice(0, EVAL_MAX)}\n… cut at ${EVAL_MAX} characters.` : body);
  }

  async function navigate(page: Page, args: Record<string, unknown>, may: May): Promise<Content[]> {
    const url = str(args, "url");
    const action = str(args, "action");
    if (url) {
      // crewd says it too, but it may be another machine's: a file of this computer is not a page for it.
      if (!/^https?:\/\//i.test(url)) throw new Error(`Only http(s) pages open in Crew's browser, not ${url}`);
      // A failure arrives as the rejection; its message is Chromium's error name.
      const loading = page.loadURL(url).catch((error: unknown) => {
        if (error instanceof Aborted) throw error;
        if (page.takeStayed?.()) throw stayed(page);
        throw new Error(`Could not load ${url}: ${error instanceof Error ? error.message : String(error)}`);
      });
      // loadURL settles when the page finishes, which some never do.
      if (!(await within(loading, LOAD_WAIT_MS))) {
        return text(`${url} is still loading after ${LOAD_WAIT_MS / 1000} s. ${whereNow(page, may, true)}`);
      }
    } else if (action === "back" || action === "forward") {
      const moved = action === "back" ? page.back() : page.forward();
      if (!moved) return text(`There is no page to go ${action} to. Still at ${page.url()}`);
      await page.navigates(500);
    } else if (action === "reload") {
      page.reload();
      await page.navigates(500);
    } else {
      throw new Error("Give a url, or an action: back, forward or reload.");
    }
    await page.waitForLoad(LOAD_WAIT_MS);
    if (page.takeStayed?.()) throw stayed(page);
    return text(whereNow(page, may, true));
  }

  /**
   * crewd has stopped waiting and told the caller the call failed, so doing
   * it now would click or type after the agent moved on. Checked when the
   * call's turn on the tab comes, and again once a cold tab has mounted.
   */
  function checkDeadline(call: BrowserCall): void {
    if (call.deadline !== undefined && driver.now() >= call.deadline) {
      throw new Error(`${call.tool} was not run: it waited past its time behind the tab's earlier calls.`);
    }
  }

  async function perform(call: BrowserCall, signal: AbortSignal): Promise<Content[]> {
    const { tab, tool, args, may = () => true, stands } = call;
    if (signal.aborted) throw reasonOf(signal);
    if (driver.before) await abortable(driver.before(), signal);
    stillStands(signal, stands);
    checkDeadline(call);
    if (tool === "close_tab") {
      // Never mounts the tab: a cold one closes from the strip as it is.
      const outcome = await driver.close(tab, call.page);
      tabs.delete(tab);
      return text(outcome === "closed" ? `Closed ${tab}.` : `${tab} was already closed.`);
    }
    if (tool === "open_tab") {
      const url = str(args, "url");
      // In before the page loads, or it loads signed out. A cookie that will not go in leaves the rest, and the tab, alone.
      let kept = false;
      if (Array.isArray(args.cookies) && args.cookies.length > 0 && driver.importCookies) {
        kept = (await driver.importCookies(url, args.cookies).catch(() => ({ kept: false }))).kept;
        stillStands(signal, stands);
      }
      const page = guarded(await abortable(driver.open(tab, call.page ?? { context: "", url, title: "" }), signal), signal, may, stands);
      await page.waitForLoad(LOAD_WAIT_MS);
      // The person was signed in there already: theirs stayed, and they should know the agent's did not come.
      if (kept) {
        driver.notice?.(page, url, "You were already signed in to this site, so the agent's session was not applied.");
      }
      if (page.heldTo?.() || !may(page.at())) return text(`Opened ${tab}. It is yours. ${whereNow(page, may)}`);
      return text(`Opened ${tab} at ${page.url()} — "${page.title()}". It is yours; browser_snapshot reads it.`);
    }
    const page = guarded(await abortable(driver.page(tab, call.page), signal), signal, may, stands);
    stillStands(signal, stands);
    checkDeadline(call);
    const does = deedOf(tool, args);
    if (does) page.tells?.(does, null);
    // Before the next call of the tab has its turn, so it is never that one's that is cleared.
    const result = await act(tab, tool, page, documentsOf(page, may), args, may).finally(() => page.tells?.(null, null));
    const notes = page.takeNotes?.() ?? [];
    // A click or a script can ask the page to leave too: what it did stands, and the page is where it was.
    if (page.takeStayed?.()) notes.push(stayed(page).message);
    return notes.length > 0 ? [...result, ...text(notes.join("\n"))] : result;
  }

  async function act(tab: string, tool: string, page: Page, docs: Documents, args: Record<string, unknown>, may: May): Promise<Content[]> {
    switch (tool) {
      case "browser_navigate":
        return navigate(page, args, may);
      case "browser_snapshot":
        return snapshot(tab, page, docs);
      case "browser_click":
        return click(tab, page, docs, args, may);
      case "browser_hover":
        return hover(tab, page, docs, args);
      case "browser_fill":
        return fill(tab, page, docs, args);
      case "browser_type":
        return typeText(docs, args);
      case "browser_press":
        return press(page, docs, args, may);
      case "browser_attach":
        return attach(tab, page, docs, args);
      case "browser_screenshot":
        return screenshot(page, docs, args, may);
      case "browser_wait_for":
        return waitFor(docs, args);
      case "browser_console": {
        const lines = page.consoleLog(may);
        return text(lines.length ? lines.join("\n") : "Nothing in the console since you started driving this tab.");
      }
      case "browser_network": {
        const lines = page.networkLog(may);
        return text(lines.length ? lines.join("\n") : "No requests since you started driving this tab.");
      }
      case "browser_evaluate":
        return evaluate(docs, args);
      default:
        throw new Error(`Unknown browser tool "${tool}".`);
    }
  }

  return {
    /**
     * Runs `call` once the tab's earlier calls are done. `source` names the
     * connection it came on, so a cancel from one crewd never stops another's.
     */
    run: (call: BrowserCall, source = "local") => {
      const controller = new AbortController();
      const key = `${source}\n${call.callId}`;
      byCall.set(key, controller);
      // Closing a tab is what ends its lease: losing the lease must not stop the close.
      const stoppable = call.tool !== "close_tab";
      const set = live.get(call.tab) ?? new Set<AbortController>();
      if (stoppable) {
        set.add(controller);
        live.set(call.tab, set);
      }
      const work = serialize(call.tab, () => perform(call, controller.signal));
      // A call stopped while it waits in line answers at once; its turn, when it comes, does nothing.
      return abortable(work, controller.signal).finally(() => {
        byCall.delete(key);
        set.delete(controller);
        if (set.size === 0 && live.get(call.tab) === set) live.delete(call.tab);
      });
    },
    /** The agent lost the tab (stopped, taken, expired, closed): every call on it ends now. */
    stopTab: (tab: string, why = STOPPED) => {
      for (const controller of live.get(tab) ?? []) controller.abort(new Aborted(why));
      live.delete(tab);
    },
    /** crewd took one call back. */
    cancel: (callId: number, source = "local") => {
      byCall.get(`${source}\n${callId}`)?.abort(new Aborted(CANCELLED));
    },
    /** A tab nobody drives any more: its uids go, so a later driver starts from a fresh snapshot. */
    forgetTab: (tab: string) => void tabs.delete(tab),
  };
}

export type AgentTools = ReturnType<typeof createAgentTools>;
