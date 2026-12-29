import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveCommand } from "../../src/lib/keymap";

const electron = vi.hoisted(() => ({
  sessionHandlers: new Map<string, (...args: unknown[]) => void>(),
  appHandlers: new Map<string, (...args: unknown[]) => void>(),
  partitions: [] as string[],
  userData: "/nonexistent/crew-guests-test",
  templates: [] as unknown[][],
  openExternal: vi.fn(),
  writeText: vi.fn(),
  clearStorageData: vi.fn(() => Promise.resolve()),
  lastSession: null as unknown,
  permissionRequest: null as null | ((...args: unknown[]) => void),
  permissionCheck: null as null | ((...args: unknown[]) => boolean),
  headers: null as null | ((details: unknown, callback: (response: unknown) => void) => void),
  beforeRequest: null as null | ((details: unknown, callback: (response: unknown) => void) => void),
  setProxy: vi.fn((_config: unknown) => Promise.resolve()),
  appForProtocol: vi.fn((_url: string) => "zoom.us.app"),
  mediaStatus: "granted" as string,
  askForMediaAccess: vi.fn(() => Promise.resolve(true)),
}));

class FakeContents extends EventEmitter {
  static next = 1;
  id = FakeContents.next++;
  destroyed = false;
  sent: [string, unknown][] = [];
  openHandler: ((details: unknown) => unknown) | null = null;
  navigationHistory = {
    restore: vi.fn(() => Promise.resolve()),
    canGoBack: () => true,
    canGoForward: () => false,
    goBack: vi.fn(),
    goForward: vi.fn(),
  };
  loadURL = vi.fn(() => Promise.resolve());
  downloadURL = vi.fn();
  print = vi.fn();
  url = "https://a.com/";
  getURL = () => this.url;
  getTitle = () => "Sign in";
  getUserAgent = () => "Chrome";
  setUserAgent = vi.fn();
  session: unknown = { getUserAgent: () => "Chrome" };
  isDestroyed = () => this.destroyed;
  send = (channel: string, value: unknown) => this.sent.push([channel, value]);
  setWindowOpenHandler = (handler: (details: unknown) => unknown) => {
    this.openHandler = handler;
  };
  destroy() {
    this.destroyed = true;
    this.emit("destroyed");
  }
}

vi.mock("electron", () => {
  const ses = {
    setUserAgent: vi.fn(),
    getUserAgent: () => "Mozilla/5.0 Chrome/140 Electron/44.2.0 crew/0.1.4",
    setPermissionRequestHandler: (handler: (...args: unknown[]) => void) => {
      electron.permissionRequest = handler;
    },
    setPermissionCheckHandler: (handler: (...args: unknown[]) => boolean) => {
      electron.permissionCheck = handler;
    },
    registerPreloadScript: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    webRequest: {
      onBeforeSendHeaders: (handler: (details: unknown, callback: (response: unknown) => void) => void) => {
        electron.headers = handler;
      },
      onBeforeRequest: (handler: (details: unknown, callback: (response: unknown) => void) => void) => {
        electron.beforeRequest = handler;
      },
      onResponseStarted: vi.fn(),
    },
    on: (name: string, handler: (...args: unknown[]) => void) => electron.sessionHandlers.set(name, handler),
    clearStorageData: electron.clearStorageData,
    clearCache: vi.fn(() => Promise.resolve()),
    clearAuthCache: vi.fn(() => Promise.resolve()),
    clearHostResolverCache: vi.fn(() => Promise.resolve()),
    closeAllConnections: vi.fn(() => Promise.resolve()),
    setProxy: electron.setProxy,
  };
  return {
    app: {
      on: (name: string, handler: (...args: unknown[]) => void) => electron.appHandlers.set(name, handler),
      getPath: (name: string) => (name === "userData" ? electron.userData : "/tmp"),
      getApplicationNameForProtocol: electron.appForProtocol,
    },
    webFrameMain: { fromId: () => null },
    BrowserWindow: { fromWebContents: (contents: { destroy: () => void }) => ({ isFocused: () => true, destroy: () => contents.destroy() }) },
    clipboard: { writeText: electron.writeText },
    Menu: {
      buildFromTemplate: (template: unknown[]) => {
        electron.templates.push(template);
        return { popup: vi.fn() };
      },
    },
    Notification: { isSupported: () => false },
    session: {
      fromPartition: (partition: string) => {
        electron.partitions.push(partition);
        electron.lastSession = ses;
        return ses;
      },
    },
    shell: { openExternal: electron.openExternal, showItemInFolder: vi.fn(), openPath: vi.fn(() => Promise.resolve("")) },
    systemPreferences: {
      getMediaAccessStatus: () => electron.mediaStatus,
      askForMediaAccess: electron.askForMediaAccess,
    },
  };
});

/** The window a page's popup is in. */
const popupWindow = (webContents: FakeContents) => Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false, setTitle: vi.fn(), showInactive: vi.fn() });
/** The person presses something in a page. */
const press = (contents: FakeContents) => contents.emit("input-event", {}, { type: "mouseDown" });

type Guests = typeof import("./guests");

let guests: Guests;
let host: FakeContents;

/** What Electron hands will-attach-webview, and whether the attach was refused. */
function willAttach(params: { src?: string; partition?: string; preload?: string }) {
  // partition here is the merged webPreferences, after webpreferences= has spread over the attribute.
  const prefs: Record<string, unknown> = { preload: "/evil.js", nodeIntegration: true, partition: "persist:evil" };
  const event = { prevented: false, preventDefault() { this.prevented = true; } };
  host.emit("will-attach-webview", event, prefs, params);
  return { prevented: event.prevented, prefs, params };
}

function didAttach(): FakeContents {
  const guest = new FakeContents();
  host.emit("did-attach-webview", {}, guest);
  return guest;
}

const PAGE = { partition: "persist:crew-browser" };
const INCOGNITO = { partition: "crew-incognito" };
const SNAPSHOT = { entries: [{ url: "https://a.com/", title: "A" }, { url: "https://b.com/", title: "B" }], index: 0 };

beforeEach(async () => {
  vi.resetModules();
  electron.appHandlers.clear();
  electron.mediaStatus = "granted";
  electron.appForProtocol.mockClear();
  electron.appForProtocol.mockImplementation(() => "zoom.us.app");
  electron.templates.length = 0;
  electron.partitions.length = 0;
  electron.openExternal.mockClear();
  electron.clearStorageData.mockClear();
  electron.setProxy.mockClear();
  guests = await import("./guests");
  host = new FakeContents();
  guests.installBrowser({ webContents: host } as never);
});

describe("attaching", () => {
  it("refuses a webview outside the partition or with a src it does not allow", () => {
    expect(willAttach({ partition: "persist:other", src: "https://a.com" }).prevented).toBe(true);
    expect(willAttach({ ...PAGE, src: "file:///etc/passwd" }).prevented).toBe(true);
    expect(willAttach({ ...PAGE, src: "https://a.com" }).prevented).toBe(false);
  });

  it("paints a background behind a page that has none", () => {
    expect(willAttach({ ...PAGE, src: "https://a.com" }).prefs.transparent).toBe(false);
  });

  it("puts every page in one session, set up once, and incognito ones in another", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    willAttach({ ...PAGE, src: "https://b.com" });
    const incognito = willAttach({ ...INCOGNITO, src: "https://a.com" });
    expect(incognito.prefs.partition).toBe("crew-incognito");
    expect(electron.partitions).toEqual(["persist:crew-browser", "crew-incognito"]);
  });

  it("refuses the per-workspace partitions pages had before", () => {
    expect(willAttach({ partition: "persist:crew-browser-ws-w1", src: "https://a.com" }).prevented).toBe(true);
    expect(willAttach({ partition: "crew-incognito-ws-w1", src: "https://a.com" }).prevented).toBe(true);
  });

  it("hardens what the element asked for", () => {
    const attached = willAttach({ ...PAGE, src: "https://a.com", preload: "/evil-attr.js" });
    expect(attached.params.preload).toBeUndefined();
    expect(attached.prefs.preload).toMatch(/guest-preload\.cjs$/);
    expect(attached.prefs.preload).not.toBe("/evil.js");
    expect(attached.prefs).toMatchObject({
      partition: "persist:crew-browser",
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
    });
  });

  it("restores a stack on the guest the token came with, past refused attaches in between", () => {
    guests.prepareRestore("t1", SNAPSHOT, null);
    willAttach({ ...PAGE, src: "https://plain.com" });
    const plain = didAttach();
    willAttach({ partition: "persist:other" });
    const restoring = willAttach({ ...PAGE, src: "about:blank#crew-restore=t1" });
    expect(restoring.params.src).toBe("");
    const restored = didAttach();
    expect(plain.navigationHistory.restore).not.toHaveBeenCalled();
    expect(restored.navigationHistory.restore).toHaveBeenCalledWith(SNAPSHOT);
  });

  it("loads a blank page when the token's snapshot is gone", () => {
    const { params } = willAttach({ ...PAGE, src: "about:blank#crew-restore=missing" });
    expect(params.src).toBe("about:blank");
    expect(didAttach().navigationHistory.restore).not.toHaveBeenCalled();
  });

  it("falls back to the active URL when restore fails", async () => {
    guests.prepareRestore("t2", SNAPSHOT, null);
    willAttach({ ...PAGE, src: "about:blank#crew-restore=t2" });
    const guest = new FakeContents();
    guest.navigationHistory.restore = vi.fn(() => Promise.reject(new Error("no")));
    host.emit("did-attach-webview", {}, guest);
    await vi.waitFor(() => expect(guest.loadURL).toHaveBeenCalledWith("https://a.com/"));
  });
});

describe("pairing attaches", () => {
  it("forgets the attaches a window was making when it reloads", () => {
    guests.prepareRestore("t3", SNAPSHOT, null);
    willAttach({ ...PAGE, src: "about:blank#crew-restore=t3" });
    host.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "app://crew/" });
    willAttach({ ...PAGE, src: "https://plain.com" });
    expect(didAttach().navigationHistory.restore).not.toHaveBeenCalled();
  });

  it("forgets them when the window's renderer goes, and answers its open questions no", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guests.noticeOnPage(guest.id, "https://a.com", "hi");
    guests.prepareRestore("t4", SNAPSHOT, null);
    willAttach({ ...PAGE, src: "about:blank#crew-restore=t4" });
    host.emit("render-process-gone", {}, { reason: "crashed" });
    willAttach({ ...PAGE, src: "https://plain.com" });
    expect(didAttach().navigationHistory.restore).not.toHaveBeenCalled();
  });

  it("skips an attach that never came past its time, when a newer one waits behind it", () => {
    vi.useFakeTimers();
    try {
      guests.prepareRestore("t5", SNAPSHOT, null);
      willAttach({ ...PAGE, src: "about:blank#crew-restore=t5" });
      vi.advanceTimersByTime(guests.ATTACH_TTL_MS + 1);
      willAttach({ ...PAGE, src: "https://plain.com" });
      expect(didAttach().navigationHistory.restore).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("pairs a guest with an attach of its own partition", () => {
    const at = 1_000;
    const queue = [
      { partition: "crew-incognito", token: "left", at },
      { partition: "persist:crew-browser", token: "mine", at },
    ];
    const mine = queue[1];
    expect(guests.pairAttach(queue, "persist:crew-browser", at)).toBe(mine);
    expect(queue).toEqual([]);
    expect(guests.pairAttach([], "persist:crew-browser", at)).toEqual({ partition: "persist:crew-browser", token: null, at });
    expect(guests.pairAttach([], null, at)).toBeNull();
  });
});

describe("the registry", () => {
  it("answers only the window that embeds a guest, and forgets it once destroyed", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(guests.ownedGuest(host as never, guest.id)).toBe(guest);
    expect(guests.ownedGuest(new FakeContents() as never, guest.id)).toBeNull();
    guest.destroy();
    expect(guests.ownedGuest(host as never, guest.id)).toBeNull();
  });
});

describe("keys inside a page", () => {
  const press = (guest: FakeContents, input: Partial<Record<string, unknown>>) => {
    const event = { prevented: false, preventDefault() { this.prevented = true; } };
    guest.emit("before-input-event", event, {
      type: "keyDown",
      key: "l",
      code: "KeyL",
      meta: false,
      control: false,
      alt: false,
      shift: false,
      isAutoRepeat: false,
      isComposing: false,
      ...input,
    });
    return event.prevented;
  };
  const live: LiveCommand[] = [{ id: "browser-focus-address", keys: "Mod+L", repeat: false }];
  const mod = process.platform === "darwin" ? { meta: true } : { control: true };

  it("swallows a live chord and sends its command to the window", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guests.setLiveCommands(host as never, live);
    expect(press(guest, mod)).toBe(true);
    expect(host.sent).toContainEqual(["browser:command", "browser-focus-address"]);
  });

  it("leaves everything else to the page", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guests.setLiveCommands(host as never, live);
    expect(press(guest, {})).toBe(false);
    expect(press(guest, { ...mod, key: "e", code: "KeyE" })).toBe(false);
    expect(press(guest, { ...mod, isComposing: true })).toBe(false);
    expect(host.sent).toEqual([]);
  });

  it("swallows a held repeat without running it again", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guests.setLiveCommands(host as never, live);
    expect(press(guest, { ...mod, isAutoRepeat: true })).toBe(true);
    expect(host.sent).toEqual([]);
  });
});

describe("the sign-in's user agent", () => {
  it("leaves the agent alone during a redirect, which would abort the app, and catches up once loaded", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const url = "https://accounts.google.com/ServiceLogin";
    guest.emit("did-redirect-navigation", { url, isMainFrame: true, isSameDocument: false });
    expect(guest.setUserAgent).not.toHaveBeenCalled();
    guest.url = url;
    guest.emit("did-stop-loading");
    expect(guest.setUserAgent).toHaveBeenCalledWith(expect.stringContaining("Firefox"));
  });
});

describe("popups and navigation", () => {
  const openUnasked = (guest: FakeContents, url: string, disposition = "foreground-tab", features = "") =>
    guest.openHandler?.({ url, disposition, features, frameName: "", referrer: {} }) as { action: string };
  const open = (guest: FakeContents, ...what: [url: string, disposition?: string, features?: string]) => {
    press(guest);
    return openUnasked(guest, ...what);
  };

  it("opens one for a press, and holds back the rest", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const opened = () => host.sent.filter(([channel]) => channel === "browser:open-tab").length;
    openUnasked(guest, "https://ad.com/");
    openUnasked(guest, "https://ad.com/w", "new-window", "width=400");
    openUnasked(guest, "mailto:a@b.c");
    expect(opened()).toBe(0);
    expect(electron.openExternal).not.toHaveBeenCalled();
    expect(host.sent).toContainEqual(["browser:held-back", { openerId: guest.id, url: "https://ad.com/" }]);
    open(guest, "https://b.com/");
    openUnasked(guest, "https://b.com/2");
    expect(opened()).toBe(1);
    guest.emit("before-input-event", { preventDefault() {} }, { type: "keyDown", key: "Enter", code: "Enter", isAutoRepeat: false });
    openUnasked(guest, "https://b.com/3");
    expect(opened()).toBe(2);
  });

  it("takes a popup's question with it, and says whose it is", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const popup = new FakeContents();
    const window = popupWindow(popup);
    popup.url = "https://accounts.google.com.evil.io/x";
    guest.emit("did-create-window", window);
    const event = { preventDefault: vi.fn() };
    window.emit("page-title-updated", event, "Sign in - Google Accounts");
    expect(event.preventDefault).toHaveBeenCalled();
    expect(window.setTitle).toHaveBeenLastCalledWith("accounts.google.com.evil.io: Sign in");
    const answered = new Promise((resolve) => electron.permissionRequest?.(popup, "geolocation", resolve, { requestingUrl: popup.url, isMainFrame: true }));
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    expect(prompts()[0]).toMatchObject({ webContentsId: guest.id });
    popup.destroy();
    expect(await answered).toBe(false);
    expect(host.sent).toContainEqual(["browser:prompt-gone", prompts()[0]?.id]);
  });

  it("turns target=_blank into a tab beside its opener", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(open(guest, "https://b.com/", "background-tab").action).toBe("deny");
    expect(host.sent).toContainEqual([
      "browser:open-tab",
      { url: "https://b.com/", background: true, openerId: guest.id, incognito: false },
    ]);
  });

  it("keeps an incognito page's new tabs and login popups incognito", () => {
    willAttach({ ...INCOGNITO, src: "https://a.com" });
    const guest = didAttach();
    open(guest, "https://b.com/", "foreground-tab");
    expect(host.sent).toContainEqual([
      "browser:open-tab",
      { url: "https://b.com/", background: false, openerId: guest.id, incognito: true },
    ]);
    const answer = open(guest, "https://login.com/", "new-window", "width=400") as unknown as {
      overrideBrowserWindowOptions: { webPreferences: Record<string, unknown> };
    };
    expect(answer.overrideBrowserWindowOptions.webPreferences.partition).toBe("crew-incognito");
  });

  it("gives a login popup a window in the same partition", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const answer = open(guest, "https://login.com/", "new-window", "width=400") as unknown as {
      action: string;
      overrideBrowserWindowOptions: { webPreferences: Record<string, unknown> };
    };
    expect(answer.action).toBe("allow");
    expect(answer.overrideBrowserWindowOptions.webPreferences).toMatchObject({
      partition: "persist:crew-browser",
      sandbox: true,
      nodeIntegration: false,
    });
    // Only the sign-in disguise: the close guard would keep the popup from closing itself.
    expect(answer.overrideBrowserWindowOptions.webPreferences.preload).toMatch(/popup-preload\.cjs$/);
  });

  it("stops a page that keeps opening windows", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const answers = Array.from({ length: 10 }, () => open(guest, "https://spam.com/"));
    expect(answers.every((answer) => answer.action === "deny")).toBe(true);
    expect(host.sent.filter(([channel]) => channel === "browser:open-tab")).toHaveLength(4);
  });

  it("guards a popup's own popups, however deep", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const first = new FakeContents();
    guest.emit("did-create-window", popupWindow(first));
    const second = new FakeContents();
    first.emit("did-create-window", popupWindow(second));
    expect(second.openHandler).not.toBeNull();
    const event = { url: "file:///etc/passwd", prevented: false, preventDefault() { this.prevented = true; } };
    second.emit("will-navigate", event);
    expect(event.prevented).toBe(true);
  });

  it("closes the person's own windows that a script in the page gets into, also by a frame, and leaves another site's", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const window = (url: string, ...origins: string[]) => {
      const popup = Object.assign(new FakeContents(), { url, mainFrame: { framesInSubtree: origins.map((origin) => ({ origin })) } });
      guest.emit("did-create-window", popupWindow(popup));
      return popup;
    };
    const signIn = window("https://accounts.google.com/", "https://accounts.google.com");
    const page = guest as unknown as Parameters<typeof guests.hasPopupsReached>[0];
    const ran = new Set(["https://a.com"]);
    expect(guests.hasPopupsReached(page, ran)).toBe(false);
    const reached = [window("https://a.com/pop", "https://a.com"), window("about:blank", "https://a.com"), window("https://b.com/", "https://b.com", "https://a.com")];
    const elsewhere = didAttach();
    expect(guests.hasPopupsReached(elsewhere as unknown as typeof page, ran)).toBe(false);
    expect(guests.hasPopupsReached(page, ran)).toBe(true);
    guests.closePopupsReached(page, ran);
    expect(reached.map((popup) => popup.destroyed)).toEqual([true, true, true]);
    expect(signIn.destroyed).toBe(false);
    expect(guests.hasPopupsReached(page, ran)).toBe(false);
  });

  it("opens no window for a page that is shut", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = Object.assign(didAttach(), { isFocused: () => false });
    const pop = () => open(guest, "https://a.com/pop", "new-window", "width=300,height=200");
    expect(pop().action).toBe("allow");
    guests.shutPage(guest as unknown as Parameters<typeof guests.shutPage>[0], new Set(["https://a.com"]));
    expect(pop().action).toBe("deny");
    guests.shutPage(guest as unknown as Parameters<typeof guests.shutPage>[0], null);
    expect(pop().action).toBe("allow");
  });

  it("closes a window that a page that is shut brings back to where its script gets in", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = Object.assign(didAttach(), { isFocused: () => false });
    const popup = Object.assign(new FakeContents(), { url: "https://b.com/", mainFrame: { framesInSubtree: [{ origin: "https://b.com" }] } });
    guest.emit("did-create-window", popupWindow(popup));
    const page = guest as unknown as Parameters<typeof guests.shutPage>[0];
    guests.shutPage(page, new Set(["https://a.com"]));
    popup.emit("did-frame-navigate", {}, "https://b.com/2", 200, "", true, 1, 1);
    expect(popup.destroyed).toBe(false);
    Object.assign(popup, { url: "about:blank", mainFrame: { framesInSubtree: [{ origin: "https://a.com" }] } });
    popup.emit("did-frame-navigate", {}, "about:blank", 200, "", true, 1, 1);
    expect(popup.destroyed).toBe(true);
  });

  it("holds mailto to the same budget as windows", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    for (let i = 0; i < 10; i++) open(guest, "mailto:a@b.c");
    expect(electron.openExternal).toHaveBeenCalledTimes(4);
  });

  it("blocks navigations off the web, in the page and in its popups", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const navigate = (contents: FakeContents, url: string) => {
      const event = { url, prevented: false, preventDefault() { this.prevented = true; } };
      contents.emit("will-navigate", event);
      return event.prevented;
    };
    expect(navigate(guest, "https://b.com/")).toBe(false);
    expect(navigate(guest, "file:///etc/passwd")).toBe(true);
    expect(navigate(guest, "mailto:a@b.c")).toBe(true);
    // The mail app is for who pressed something in the page, once for each press.
    expect(electron.openExternal).not.toHaveBeenCalled();
    guest.emit("input-event", {}, { type: "mouseDown" });
    for (let i = 0; i < 3; i++) navigate(guest, "mailto:a@b.c");
    expect(electron.openExternal.mock.calls).toEqual([["mailto:a@b.c"]]);
    const popup = new FakeContents();
    guest.emit("did-create-window", popupWindow(popup));
    expect(navigate(popup, "javascript:alert(1)")).toBe(true);
  });
});

describe("the context menu", () => {
  const params = {
    x: 1,
    y: 2,
    linkURL: "",
    srcURL: "",
    mediaType: "none",
    hasImageContents: false,
    isEditable: false,
    selectionText: "",
    editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true },
  };
  const labels = () =>
    (electron.templates.at(-1) as { label?: string; role?: string; type?: string }[]).map(
      (item) => item.label ?? item.role ?? item.type,
    );

  it("offers link actions for a web link and none for a javascript: one", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("context-menu", {}, { ...params, linkURL: "https://b.com/" });
    expect(labels()).toContain("Open link in new tab");
    guest.emit("context-menu", {}, { ...params, linkURL: "javascript:alert(1)" });
    expect(labels()).not.toContain("Open link in new tab");
  });

  const click = (label: string) =>
    (electron.templates.at(-1) as { label?: string; click?: () => void }[]).find((item) => item.label === label)?.click?.();

  it("opens a link in an incognito tab from a regular page", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("context-menu", {}, { ...params, linkURL: "https://b.com/" });
    click("Open link in private tab");
    expect(host.sent).toContainEqual([
      "browser:open-tab",
      { url: "https://b.com/", background: true, openerId: guest.id, incognito: true },
    ]);
  });

  it("offers no second incognito item on an incognito page, whose new tabs are incognito already", () => {
    willAttach({ ...INCOGNITO, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("context-menu", {}, { ...params, linkURL: "https://b.com/" });
    expect(labels()).not.toContain("Open link in private tab");
    click("Open link in new tab");
    expect(host.sent).toContainEqual([
      "browser:open-tab",
      { url: "https://b.com/", background: true, openerId: guest.id, incognito: true },
    ]);
  });

  it("offers editing roles in a field, and always back, forward, reload, print and inspect", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("context-menu", {}, { ...params, isEditable: true });
    expect(labels()).toEqual(
      expect.arrayContaining(["cut", "copy", "paste", "selectAll", "Back", "Forward", "Reload", "Print", "Inspect element"]),
    );
    click("Print");
    expect(guest.print).toHaveBeenCalled();
  });

  it("saves a link with a dialog, and sends one to the default browser", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("context-menu", {}, { ...params, linkURL: "https://b.com/file.zip" });
    click("Save link as");
    expect(guest.downloadURL).toHaveBeenCalledWith("https://b.com/file.zip");
    const item = downloadItem("https://b.com/file.zip");
    electron.sessionHandlers.get("will-download")?.({}, item, guest);
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({ defaultPath: "/tmp/evil.sh" });
    expect(item.setSavePath).not.toHaveBeenCalled();
    click("Open link in default browser");
    expect(electron.openExternal).toHaveBeenCalledWith("https://b.com/file.zip");
  });

  it("offers to open and save an image", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("context-menu", {}, { ...params, mediaType: "image", hasImageContents: true, srcURL: "https://a.com/i.png" });
    expect(labels()).toEqual(expect.arrayContaining(["Open image in new tab", "Save image as", "Copy image"]));
    click("Open image in new tab");
    expect(host.sent).toContainEqual([
      "browser:open-tab",
      { url: "https://a.com/i.png", background: true, openerId: guest.id, incognito: false },
    ]);
    guest.emit("context-menu", {}, { ...params, mediaType: "image", hasImageContents: true, srcURL: "data:image/png;base64,AA" });
    expect(labels()).not.toContain("Open image in new tab");
    expect(labels()).toContain("Save image as");
  });
});

describe("incognito sessions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it("wipes the session a moment after its last page goes, not before", async () => {
    willAttach({ ...INCOGNITO, src: "https://a.com" });
    const first = didAttach();
    willAttach({ ...INCOGNITO, src: "https://b.com" });
    const second = didAttach();
    first.destroy();
    await vi.advanceTimersByTimeAsync(5000);
    expect(electron.clearStorageData).not.toHaveBeenCalled();
    second.destroy();
    await vi.advanceTimersByTimeAsync(999);
    expect(electron.clearStorageData).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(electron.clearStorageData).toHaveBeenCalledTimes(1);
  });

  it("keeps the session when a page is rebuilt right after its guest goes", async () => {
    willAttach({ ...INCOGNITO, src: "https://a.com" });
    didAttach().destroy();
    willAttach({ ...INCOGNITO, src: "https://a.com" });
    didAttach();
    await vi.advanceTimersByTimeAsync(5000);
    expect(electron.clearStorageData).not.toHaveBeenCalled();
  });

  it("never wipes the saved session", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    didAttach().destroy();
    await vi.advanceTimersByTimeAsync(5000);
    expect(electron.clearStorageData).not.toHaveBeenCalled();
  });
});

function downloadItem(url = "https://a.com/f.zip") {
  const item = new EventEmitter() as EventEmitter & Record<string, unknown>;
  let state = "progressing";
  Object.assign(item, {
    getFilename: () => "../../evil.sh",
    getURL: () => url,
    setSavePath: vi.fn(),
    setSaveDialogOptions: vi.fn(),
    getSavePath: () => "/tmp/evil.sh",
    getReceivedBytes: () => 10,
    getTotalBytes: () => 20,
    getState: () => state,
    isPaused: () => false,
    canResume: () => false,
    cancel: vi.fn(),
    finish: (next: string) => {
      state = next;
      item.emit("done", {}, next);
    },
  });
  return item as typeof item & { finish: (state: string) => void };
}

describe("downloads", () => {
  const reports = () =>
    host.sent.filter(([channel]) => channel === "browser:downloads").map(([, info]) => info as Record<string, unknown>);

  it("reports a page's download to its window, asking where to save it from Downloads with a safe name", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const item = downloadItem();
    electron.sessionHandlers.get("will-download")?.({}, item, guest);
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({ defaultPath: "/tmp/evil.sh" });
    expect(item.setSavePath).not.toHaveBeenCalled();
    item.finish("completed");
    const sent = reports();
    expect(sent[0]).toMatchObject({ webContentsId: guest.id, filename: "evil.sh", state: "progressing" });
    expect(sent.at(-1)).toMatchObject({ webContentsId: guest.id, state: "completed", received: 10, total: 20 });
    expect(new Set(sent.map((info) => info.id)).size).toBe(1);
  });

  it("credits a login popup's download to the page that opened it", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const popup = new FakeContents();
    guest.emit("did-create-window", popupWindow(popup));
    electron.sessionHandlers.get("will-download")?.({}, downloadItem(), popup);
    expect(reports()[0]).toMatchObject({ webContentsId: guest.id });
  });

  it("cancels a burst of downloads", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const items = Array.from({ length: 15 }, () => downloadItem());
    for (const item of items) electron.sessionHandlers.get("will-download")?.({}, item, guest);
    expect(items.filter((item) => (item.cancel as ReturnType<typeof vi.fn>).mock.calls.length > 0)).toHaveLength(5);
  });

  it("saves a blob the page opens or navigates to", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const answer = guest.openHandler?.({ url: "blob:https://a.com/x", disposition: "foreground-tab", features: "" });
    expect(answer).toEqual({ action: "deny" });
    expect(guest.downloadURL).toHaveBeenCalledWith("blob:https://a.com/x");
    const event = { url: "blob:https://a.com/y", prevented: false, preventDefault() { this.prevented = true; } };
    guest.emit("will-navigate", event);
    expect(event.prevented).toBe(true);
    expect(guest.downloadURL).toHaveBeenCalledWith("blob:https://a.com/y");
  });
});

/** The prompts main sent the window, oldest first. */
const prompts = () =>
  host.sent.filter(([channel]) => channel === "browser:prompt").map(([, prompt]) => prompt as Record<string, unknown>);

async function answer(id: unknown, value: unknown) {
  const { answer: reply } = await import("./prompts");
  reply(host as never, id, value);
}

describe("permissions", () => {
  const request = (guest: FakeContents, permission: string, details: Record<string, unknown> = {}) =>
    new Promise<boolean>((resolve) =>
      electron.permissionRequest?.(guest, permission, resolve, {
        requestingUrl: "https://meet.example.com/room",
        isMainFrame: true,
        ...details,
      }),
    );

  it("grants what reaches no further than the page without asking", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(await request(guest, "fullscreen")).toBe(true);
    expect(await request(guest, "midi")).toBe(false);
    expect(prompts()).toEqual([]);
  });

  it("asks over the page, and remembers an answer the person asked to keep", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const first = request(guest, "media", { mediaTypes: ["video", "audio"] });
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    const [prompt] = prompts();
    expect(prompt).toMatchObject({
      kind: "permission",
      webContentsId: guest.id,
      origin: "https://meet.example.com",
      permissions: ["camera", "microphone"],
    });
    await answer(prompt?.id, { allow: true, remember: true });
    expect(await first).toBe(true);
    expect(await request(guest, "media", { mediaTypes: ["audio"] })).toBe(true);
    expect(prompts()).toHaveLength(1);
    expect(electron.permissionCheck?.(guest, "media", "https://meet.example.com", { mediaType: "video", isMainFrame: true })).toBe(true);
    expect(electron.permissionCheck?.(guest, "media", "https://other.com", { mediaType: "video", isMainFrame: true })).toBe(false);
  });

  it("asks again after a refusal that was not kept", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const first = request(guest, "notifications");
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    await answer(prompts()[0]?.id, { allow: false, remember: false });
    expect(await first).toBe(false);
    void request(guest, "notifications");
    await vi.waitFor(() => expect(prompts()).toHaveLength(2));
  });

  it("answers from what the window sent, and refuses a blocked site outright", async () => {
    guests.setSitePermissions({ "https://meet.example.com": { geolocation: "block", notifications: "allow" } });
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(await request(guest, "geolocation")).toBe(false);
    expect(await request(guest, "notifications")).toBe(true);
    expect(prompts()).toEqual([]);
  });

  it("asks again for what the site was let use while the page is an agent's, or has a script of one", async () => {
    const kept = { geolocation: "allow", "clipboard-read": "allow", camera: "allow", microphone: "block" };
    guests.setSitePermissions({ "https://meet.example.com": kept });
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const { bindTab, releaseUnleased } = await import("./tab-guests");
    const tab = "browser:a";
    bindTab(tab, guest as never);
    const may = () => electron.permissionCheck?.(guest, "clipboard-read", "https://meet.example.com", { isMainFrame: true });
    const asksFor = async (permission: string, details: Record<string, unknown> = {}) => {
      const before = prompts().length;
      const asked = request(guest, permission, details);
      await vi.waitFor(() => expect(prompts()).toHaveLength(before + 1));
      await answer(prompts().at(-1)?.id, { allow: false, remember: false });
      expect(await asked).toBe(false);
    };
    let scripted = false;
    guests.setAgentRules({ goes: () => true, mayUse: () => true, hasScript: () => scripted, strangerTo: () => null, strays: () => false });
    expect(await request(guest, "geolocation")).toBe(true);
    for (const has of ["it", "a script in it"]) {
      if (has === "it") releaseUnleased(new Set([tab]), new Set(), new Set([tab]));
      else {
        releaseUnleased(new Set([tab]), new Set([tab]));
        scripted = true;
      }
      expect(may()).toBe(false);
      await asksFor("geolocation");
      await asksFor("clipboard-read");
      await asksFor("media", { mediaTypes: ["video"] });
      const count = prompts().length;
      expect(await request(guest, "media", { mediaTypes: ["audio"] })).toBe(false);
      expect(prompts()).toHaveLength(count);
    }
    scripted = false;
    expect([may(), await request(guest, "geolocation")]).toEqual([true, true]);
  });

  it("drops a question when its page navigates away, answering no", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const pending = request(guest, "geolocation");
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://b.com/" });
    expect(await pending).toBe(false);
    expect(host.sent).toContainEqual(["browser:prompt-gone", prompts()[0]?.id]);
  });

  it("ignores an answer from a window that wasn't asked", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    let settled = false;
    void request(guest, "geolocation").then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    const { answer: reply } = await import("./prompts");
    reply(new FakeContents() as never, prompts()[0]?.id, { allow: true, remember: true });
    await Promise.resolve();
    expect(settled).toBe(false);
  });

  it("keeps an incognito page's decisions out of the saved sessions", async () => {
    willAttach({ ...INCOGNITO, src: "https://a.com" });
    const incognito = didAttach();
    const first = request(incognito, "notifications");
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    await answer(prompts()[0]?.id, { allow: true, remember: true });
    expect(await first).toBe(true);
    willAttach({ ...PAGE, src: "https://a.com" });
    const saved = didAttach();
    void request(saved, "notifications");
    await vi.waitFor(() => expect(prompts()).toHaveLength(2));
  });

  it("tells the person when macOS keeps the camera from Crew", async () => {
    if (process.platform !== "darwin") return;
    electron.mediaStatus = "denied";
    guests.setSitePermissions({ "https://meet.example.com": { camera: "allow" } });
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(await request(guest, "media", { mediaTypes: ["video"] })).toBe(false);
    expect(prompts()[0]).toMatchObject({ kind: "system", permissions: ["camera"] });
  });
});

describe("another app's links", () => {
  const navigate = (contents: FakeContents, url: string) => {
    const event = { url, prevented: false, preventDefault() { this.prevented = true; } };
    contents.emit("will-navigate", event);
    return event.prevented;
  };

  it("opens the app only after the person says yes", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(navigate(guest, "zoommtg://zoom.us/join?confno=1")).toBe(true);
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    expect(prompts()[0]).toMatchObject({ kind: "external", app: "zoom.us", scheme: "zoommtg", origin: "https://a.com" });
    expect(electron.openExternal).not.toHaveBeenCalled();
    await answer(prompts()[0]?.id, { open: true });
    await vi.waitFor(() => expect(electron.openExternal).toHaveBeenCalledWith("zoommtg://zoom.us/join?confno=1"));
  });

  it("drops a link no app handles, and never asks about Crew's own schemes", async () => {
    electron.appForProtocol.mockImplementation(() => "");
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    expect(navigate(guest, "nothing://x")).toBe(true);
    expect(navigate(guest, "crew-file://a/b")).toBe(true);
    await Promise.resolve();
    expect(prompts()).toEqual([]);
  });

  it("asks through the permission Chromium raises for a frame's link", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    const granted = new Promise<boolean>((resolve) =>
      electron.permissionRequest?.(guest, "openExternal", resolve, {
        requestingUrl: "https://a.com/",
        isMainFrame: false,
        externalURL: "slack://open",
      }),
    );
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    await answer(prompts()[0]?.id, { open: false });
    expect(await granted).toBe(false);
  });

  it("limits how often one page can ask", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    for (let i = 0; i < 10; i++) navigate(guest, "zoommtg://x");
    await vi.waitFor(() => expect(prompts()).toHaveLength(3));
  });
});

describe("site sign-in", () => {
  const login = (contents: FakeContents | null, isProxy = false) => {
    const callback = vi.fn();
    const event = { prevented: false, preventDefault() { this.prevented = true; } };
    electron.appHandlers.get("login")?.(
      event,
      contents,
      { url: "http://intranet.example.com/admin" },
      { isProxy, scheme: "basic", host: "intranet.example.com", port: 80, realm: "Admin" },
      callback,
    );
    return { callback, event };
  };

  it("asks for a page's basic auth over that page and answers with what was typed", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    (guest as unknown as { session: unknown }).session = sessionOf();
    const { callback, event } = login(guest);
    expect(event.prevented).toBe(true);
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    expect(prompts()[0]).toMatchObject({ kind: "auth", origin: "http://intranet.example.com", realm: "Admin", secure: false });
    await answer(prompts()[0]?.id, { username: "me", password: "pw" });
    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith("me", "pw"));
  });

  it("cancels the sign-in when the person does", async () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    (guest as unknown as { session: unknown }).session = sessionOf();
    const { callback } = login(guest);
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    await answer(prompts()[0]?.id, null);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith());
  });

  it("leaves the app's own windows to Electron", () => {
    const { event } = login(new FakeContents());
    expect(event.prevented).toBe(false);
  });
});

/** The one fake session every partition shares; the page sessions are recognized by it. */
function sessionOf() {
  return electron.lastSession;
}

describe("hung pages", () => {
  it("tells the window a page stopped answering, and when it came back", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guest.emit("unresponsive");
    guest.emit("responsive");
    expect(host.sent.filter(([channel]) => channel === "browser:responsive")).toEqual([
      ["browser:responsive", { webContentsId: guest.id, hung: true }],
      ["browser:responsive", { webContentsId: guest.id, hung: false }],
    ]);
  });
});

describe("Google sign-in", () => {
  it("goes by Firefox's name on the sign-in page and by its own elsewhere", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach() as FakeContents & Record<string, unknown>;
    let agent = "Chrome";
    Object.assign(guest, {
      session: { getUserAgent: () => "Chrome" },
      getUserAgent: () => agent,
      setUserAgent: (next: string) => {
        agent = next;
      },
    });
    guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://accounts.google.com/signin" });
    expect(agent).toMatch(/Firefox/);
    guest.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false, url: "https://x.com/" });
    expect(agent).toMatch(/Firefox/);
    guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://mail.google.com/" });
    expect(agent).toBe("Chrome");
  });

  it("leaves a page request's client hints as they are", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const callback = vi.fn();
    const requestHeaders = { "sec-ch-ua": '"Chromium";v="152"' };
    electron.headers?.({ url: "https://github.com/", requestHeaders }, callback);
    expect(callback.mock.calls[0]?.[0]).toEqual({ requestHeaders });
  });
});

describe("stress", () => {
  it("leaves the registry empty after 1,000 attach and destroy cycles", () => {
    const ids: number[] = [];
    for (let i = 0; i < 1000; i++) {
      willAttach({ ...PAGE, src: "https://a.com" });
      const guest = didAttach();
      ids.push(guest.id);
      guest.destroy();
    }
    expect(ids.every((id) => guests.ownedGuest(host as never, id) === null)).toBe(true);
  });
});

describe("remote machines", () => {
  type Answer = { redirectURL?: string; requestHeaders?: Record<string, string> };
  const request = (url: string, webContentsId: number | undefined, resourceType = "mainFrame") => {
    let answer: Answer = {};
    electron.beforeRequest?.({ url, webContentsId, resourceType }, (response) => {
      answer = response as Answer;
    });
    return answer;
  };
  const headers = (url: string, webContentsId: number | undefined, requestHeaders: Record<string, string> = {}) => {
    let answer: Answer = {};
    electron.headers?.({ url, webContentsId, requestHeaders }, (response) => {
      answer = response as Answer;
    });
    return answer.requestHeaders ?? {};
  };
  const remotePage = () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    guests.setGuestMachine(guest as never, "sandbox");
    return guest;
  };

  it("moves a remote page's localhost to its machine's name, and leaves the rest alone", () => {
    const guest = remotePage();
    expect(request("http://localhost:3200/login?next=1", guest.id).redirectURL).toBe("http://sandbox.localhost:3200/login?next=1");
    expect(request("http://127.0.0.1:3000/", guest.id, "subFrame").redirectURL).toBe("http://sandbox.localhost:3000/");
    expect(request("http://sandbox.localhost:3000/", guest.id)).toEqual({});
    expect(request("https://example.com/", guest.id)).toEqual({});
  });

  it("keeps a subresource's URL and names the machine in a header instead", () => {
    const guest = remotePage();
    guest.url = "http://sandbox.localhost:4000/";
    expect(request("http://localhost:4000/api", guest.id, "xhr")).toEqual({});
    expect(headers("http://localhost:4000/api", guest.id)).toMatchObject({ "x-crew-machine": "sandbox" });
    // Only plain HTTP shows its headers to the relay.
    expect(headers("https://localhost:4000/api", guest.id)).not.toHaveProperty("x-crew-machine");
    expect(headers("http://example.com/", guest.id)).not.toHaveProperty("x-crew-machine");
  });

  it("asks before a page from the web reaches an app on this computer or on its machine, and remembers it", async () => {
    await guests.setMachines(new Map([["sandbox", null]]));
    const guest = remotePage();
    const xhr = (url: string) => new Promise((resolve) => electron.beforeRequest?.({ id: 1, url, webContentsId: guest.id, resourceType: "xhr", initiatorOrigin: "https://a.com" }, resolve));
    const first = xhr("http://localhost:4000/api");
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    expect(prompts()[0]).toMatchObject({ kind: "permission", origin: "https://a.com", permissions: ["machine-apps"], machine: "sandbox" });
    await answer(prompts()[0]?.id, { allow: true, remember: true });
    expect(await first).toEqual({});
    expect(await xhr("http://sandbox.localhost:4000/api")).toEqual({});
    // The relay hears of a machine only from plain HTTP: the rest goes to this computer.
    const socket = xhr("ws://localhost:4000/");
    await vi.waitFor(() => expect(prompts()).toHaveLength(2));
    expect(prompts()[1]).toMatchObject({ permissions: ["local-apps"] });
    await answer(prompts()[1]?.id, { allow: false, remember: true });
    expect(await socket).toEqual({ cancel: true });
    expect(await xhr("http://127.0.0.1.:4000/")).toEqual({});
    guests.setSitePermissions({});
    await guests.setMachines(new Map());
  });

  it("asks again, once a page, for what a site was let reach while an agent of another machine has it", async () => {
    guests.setSitePermissions({ "https://a.com": { "local-apps": "allow" } });
    willAttach({ ...PAGE, src: "https://a.com" });
    const guest = didAttach();
    let stranger: string | null = null;
    const heard: (string | null)[] = [];
    guests.setAgentRules({ goes: () => true, mayUse: () => true, hasScript: () => false, strangerTo: (_page, reached) => (heard.push(reached), stranger), strays: () => false });
    const xhr = () => new Promise((resolve) => electron.beforeRequest?.({ id: 1, url: "http://localhost:4000/api", webContentsId: guest.id, resourceType: "xhr", initiatorOrigin: "https://a.com" }, resolve));
    expect(await xhr()).toEqual({});
    expect(heard).toEqual([null]);
    stranger = "devbox";
    for (const load of [1, 2]) {
      const asked = xhr();
      await vi.waitFor(() => expect(prompts()).toHaveLength(load));
      expect(prompts().at(-1)).toMatchObject({ permissions: ["local-apps"], origin: "https://a.com" });
      await answer(prompts().at(-1)?.id, { allow: true, remember: false });
      expect(await asked).toEqual({});
      expect(await xhr()).toEqual({});
      expect(prompts()).toHaveLength(load);
      guest.emit("did-navigate");
    }
    stranger = null;
    expect(await xhr()).toEqual({});
    guests.setAgentRules({ goes: () => true, mayUse: () => true, hasScript: () => false, strangerTo: () => null, strays: () => false });
    guests.setSitePermissions({});
  });

  it("asks again for what a service worker reaches while an agent of another machine has a page of its site, or one with its site in a frame", async () => {
    guests.setSitePermissions({ "https://a.com": { "local-apps": "allow" } });
    willAttach({ ...PAGE, src: "https://a.com" });
    const own = didAttach();
    willAttach({ ...PAGE, src: "https://a.com" });
    const taken = didAttach();
    for (const page of [own, taken]) page.session = sessionOf();
    let stranger = false;
    guests.setAgentRules({ goes: () => true, mayUse: () => true, hasScript: () => false, strangerTo: (page) => (stranger && page.id === taken.id ? "devbox" : null), strays: () => false });
    const worker = () => new Promise((resolve) => electron.beforeRequest?.({ id: 1, url: "http://localhost:4000/api", resourceType: "xhr", initiatorOrigin: "https://a.com" }, resolve));
    expect(await worker()).toEqual({});
    stranger = true;
    for (const [round, place] of ["https://a.com/", "https://b.com/"].entries()) {
      taken.url = place;
      Object.assign(taken, { mainFrame: { framesInSubtree: [{ origin: new URL(place).origin }, { origin: "https://a.com" }] } });
      const asked = worker();
      await vi.waitFor(() => expect(prompts()).toHaveLength(round + 1));
      expect(prompts().at(-1)).toMatchObject({ permissions: ["local-apps"], origin: "https://a.com", webContentsId: taken.id });
      await answer(prompts().at(-1)?.id, { allow: round === 0, remember: false });
      expect(await asked).toEqual(round === 0 ? {} : { cancel: true });
      if (round === 0) expect(await worker()).toEqual({});
      taken.emit("did-navigate");
    }
    // One that is on another site has nothing to do with it.
    Object.assign(taken, { mainFrame: { framesInSubtree: [{ origin: "https://b.com" }] } });
    expect(await worker()).toEqual({});
    // With none left there, a worker still at work gets nothing.
    own.url = "https://b.com/";
    expect(await worker()).toEqual({ cancel: true });
    expect(prompts()).toHaveLength(2);
    guests.setAgentRules({ goes: () => true, mayUse: () => true, hasScript: () => false, strangerTo: () => null, strays: () => false });
    guests.setSitePermissions({});
  });

  it("drops a machine header a page wrote itself", () => {
    willAttach({ ...PAGE, src: "https://a.com" });
    const local = didAttach();
    expect(request("http://localhost:3000/", local.id)).toEqual({});
    expect(headers("http://localhost:3000/", local.id, { "X-Crew-Machine": "sandbox" })).not.toHaveProperty("X-Crew-Machine");
    expect(headers("http://localhost:3000/", undefined, { "x-crew-machine": "sandbox" })).not.toHaveProperty("x-crew-machine");
  });

  it("forgets a page's machine once it is gone", () => {
    const guest = remotePage();
    guest.destroy();
    expect(request("http://localhost:3000/", guest.id)).toEqual({});
  });

  it("knows a restored page's machine before its stack loads", () => {
    guests.prepareRestore("t3", SNAPSHOT, "sandbox");
    willAttach({ ...PAGE, src: "about:blank#crew-restore=t3" });
    const guest = didAttach();
    expect(guest.navigationHistory.restore).toHaveBeenCalled();
    expect(request("http://localhost:3000/", guest.id).redirectURL).toBe("http://sandbox.localhost:3000/");
  });

  it("sends loopback through the relay while there is a machine, and straight out once there is none", async () => {
    await guests.setMachines(new Map([["sandbox", null]]));
    const proxied = electron.setProxy.mock.calls.map(([config]) => config as { mode: string; proxyRules?: string });
    expect(proxied.length).toBeGreaterThan(0);
    expect(proxied.every((config) => config.mode === "fixed_servers" && /^127\.0\.0\.1:\d+$/.test(config.proxyRules ?? ""))).toBe(true);
    // A machine coming or going keeps the relay: pages' open connections stay up.
    electron.setProxy.mockClear();
    await guests.setMachines(new Map([["sandbox", null], ["falcon-heavy", null]]));
    expect(electron.setProxy).not.toHaveBeenCalled();
    await guests.setMachines(new Map());
    expect(electron.setProxy.mock.calls.map(([config]) => (config as { mode: string }).mode)).toEqual(["direct", "direct"]);
  });

  it("answers the relay's challenge with its token, and no other proxy's", async () => {
    await guests.setMachines(new Map([["sandbox", null]]));
    const port = Number((electron.setProxy.mock.calls[0]?.[0] as { proxyRules: string }).proxyRules.split(":")[1]);
    const challenge = (host: string, at: number) => {
      const callback = vi.fn();
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      electron.appHandlers.get("login")?.(event, null, { url: "http://localhost:3000/" }, { isProxy: true, host, port: at, realm: "crew" }, callback);
      return { event, callback };
    };
    const ours = challenge("127.0.0.1", port);
    expect(ours.event.prevented).toBe(true);
    const [user, pass] = ours.callback.mock.calls[0] as [string, string];
    expect(user).toMatch(/^[0-9a-f]{48}$/);
    expect(pass).toBe(user);
    expect(challenge("127.0.0.1", port + 1).event.prevented).toBe(false);
    expect(challenge("10.0.0.1", port).event.prevented).toBe(false);
    await guests.setMachines(new Map());
  });
});

describe("the partitions workspaces had", () => {
  it("are removed, and nothing else is", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "crew-partitions-"));
    const partitions = path.join(root, "Partitions");
    for (const name of ["crew-browser", "crew-browser-ws-w1", "crew-browser-ws-w2", "other"]) {
      await mkdir(path.join(partitions, name, "Network"), { recursive: true });
    }
    vi.resetModules();
    electron.userData = root;
    try {
      const fresh: Guests = await import("./guests");
      await fresh.sweepWorkspacePartitions();
      expect((await readdir(partitions)).sort()).toEqual(["crew-browser", "other"]);
    } finally {
      electron.userData = "/nonexistent/crew-guests-test";
      await rm(root, { recursive: true, force: true });
    }
  });
});
