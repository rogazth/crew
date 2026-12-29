import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { UNSAVED } from "./agent-tools";
import { cdpPage, holdFiles, PAGE_CRASHED, setHeldTo, type TabRules } from "./cdp-page";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", once: () => {} } }));

/** A guest whose debugger records what it is sent and answers only what a test lets it. */
function fakeGuest() {
  const sent: { method: string; params: Record<string, unknown> | undefined }[] = [];
  let crashed = false;
  let at = "https://one.example/";
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => true,
    attach: () => {},
    detach: () => {},
    sendCommand: (method: string, params?: Record<string, unknown>) => {
      sent.push({ method, params });
      // Enabling a domain answers; anything else hangs, as on a stuck page.
      return method.endsWith(".enable") || method === "Page.handleJavaScriptDialog" ? Promise.resolve({}) : new Promise(() => {});
    },
  });
  const guest = Object.assign(new EventEmitter(), {
    id: 7,
    debugger: debug,
    isCrashed: () => crashed,
    isDestroyed: () => false,
    setBackgroundThrottling: () => {},
    getURL: () => at,
    get mainFrame() {
      return { url: at, origin: new URL(at).origin };
    },
    go: (url: string) => {
      at = url;
      guest.emit("did-navigate");
    },
    loadURL: (_url: string): Promise<void> => Promise.resolve(),
    reload: () => {},
    crash: () => {
      crashed = true;
      guest.emit("render-process-gone", {}, { reason: "crashed" });
    },
  });
  return { guest, sent };
}

describe("cdp page", () => {
  it("fails a command at once when the page crashes, not after its timeout", async () => {
    const { guest } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents);
    const waiting = page.send("Runtime.evaluate", {}, 60_000);
    guest.crash();
    await expect(waiting).rejects.toThrow(PAGE_CRASHED);
    // And a command sent to the crashed page never reaches it.
    await expect(page.send("Runtime.evaluate", {}, 60_000)).rejects.toThrow(PAGE_CRASHED);
  });

  it("declines a question the page asks, and tells what waited what it said", async () => {
    const { guest, sent } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents);
    const waiting = page.send("Input.dispatchMouseEvent", {}, 60_000);
    guest.debugger.emit("message", {}, "Page.javascriptDialogOpening", { type: "confirm", message: "Delete   everything?" });
    await expect(waiting).rejects.toThrow('The page showed a confirm dialog saying "Delete everything?", and Crew declined it.');
    expect(sent).toContainEqual({ method: "Page.handleJavaScriptDialog", params: { accept: false } });
  });

  it("closes an alert", async () => {
    const { guest, sent } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents);
    const waiting = page.send("Input.dispatchMouseEvent", {}, 60_000);
    guest.debugger.emit("message", {}, "Page.javascriptDialogOpening", { type: "alert", message: "x".repeat(300) });
    await expect(waiting).rejects.toThrow(/an alert dialog saying "x{200}…", and Crew closed it\./);
    expect(sent).toContainEqual({ method: "Page.handleJavaScriptDialog", params: { accept: true } });
  });

  const opening = (guest: ReturnType<typeof fakeGuest>["guest"], type: string, message = "") =>
    guest.debugger.emit("message", {}, "Page.javascriptDialogOpening", { type, message });
  const answers = (sent: { method: string; params: unknown }[]) =>
    sent.filter((command) => command.method === "Page.handleJavaScriptDialog").map((command) => command.params);
  const rules = (over: Partial<Record<keyof TabRules, boolean>>): TabRules => ({
    isLocked: () => over.isLocked ?? true,
    agentsOwn: () => over.agentsOwn ?? false,
    isTaken: () => over.isTaken ?? false,
  });

  it("stays on the person's page when it has unsaved changes, and says so", async () => {
    const { guest, sent } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents);
    // A click that leaves waits behind the question.
    const waiting = page.send("Input.dispatchMouseEvent", {}, 60_000);
    opening(guest, "beforeunload");
    await expect(waiting).rejects.toThrow(UNSAVED);
    expect(page.takeStayed?.()).toBe(false);
    // A reload has nothing waiting: whoever asked for it finds out from the page, once.
    page.reload();
    opening(guest, "beforeunload");
    expect(page.takeStayed?.()).toBe(true);
    expect(page.takeStayed?.()).toBe(false);
    expect(answers(sent)).toEqual([{ accept: false }, { accept: false }]);
  });

  it("leaves an agent's own page, and reports the load that took over", async () => {
    const { guest, sent } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents, rules({ agentsOwn: true }));
    // Electron drops the load that waited on the question, then the page goes.
    const leave = (then: () => void) => async () => {
      opening(guest, "beforeunload");
      setTimeout(() => {
        guest.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
        then();
        guest.emit("did-stop-loading");
      }, 5);
      throw new Error("ERR_FAILED (-2)");
    };
    guest.loadURL = leave(() => guest.emit("did-navigate"));
    await expect(page.loadURL("https://example.com/")).resolves.toBeUndefined();
    expect(answers(sent)).toEqual([{ accept: true }]);

    guest.loadURL = leave(() => guest.emit("did-fail-load", {}, -324, "ERR_EMPTY_RESPONSE", "https://example.com/", true));
    await expect(page.loadURL("https://example.com/")).rejects.toThrow("ERR_EMPTY_RESPONSE");
  });

  it("still reports a load that failed with no question asked", async () => {
    const { guest } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents, rules({ agentsOwn: true }));
    guest.loadURL = async () => {
      throw new Error("ERR_ABORTED (-3)");
    };
    await expect(page.loadURL("https://example.com/file.zip")).rejects.toThrow("ERR_ABORTED");
    expect(guest.listenerCount("did-navigate")).toBe(0);
  });

  it("leaves every dialog to the person unless an agent has the page to itself", async () => {
    const { guest, sent } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents, rules({ isLocked: false, agentsOwn: true }));
    const waits = /confirm dialog saying "Send it\?"\. The user has control of this tab, so it waits for their answer\./;
    const waiting = page.send("Runtime.evaluate", {}, 60_000);
    opening(guest, "confirm", "Send it?");
    await expect(waiting).rejects.toThrow(waits);
    // Nothing gets past an open dialog, so what comes next says it at once.
    await expect(page.send("DOM.getDocument", {}, 60_000)).rejects.toThrow(waits);
    await expect(page.loadURL("https://example.com/")).rejects.toThrow(waits);
    expect(() => page.reload()).toThrow(waits);
    opening(guest, "beforeunload");
    expect(answers(sent)).toEqual([]);

    guest.debugger.emit("message", {}, "Page.javascriptDialogClosed", { result: true });
    await expect(page.loadURL("https://example.com/")).resolves.toBeUndefined();
  });

  it("opens no file dialog while an agent has the page, and says what the page asked", async () => {
    const { guest, sent } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents, rules({}));
    const asked = () => sent.filter(({ method }) => method === "Page.setInterceptFileChooserDialog").map(({ params }) => params?.enabled);
    expect(asked()).toEqual([true]);
    guest.debugger.emit("message", {}, "Page.fileChooserOpened", { mode: "selectSingle", backendNodeId: 3 });
    expect(page.takeNotes?.()).toEqual([expect.stringMatching(/browser_act attach/)]);
    expect(page.takeNotes?.()).toEqual([]);
    // The person's own opens as it does anywhere.
    holdFiles(guest as unknown as WebContents, false);
    expect(asked()).toEqual([true, false]);
  });

  it("tells of the console and the network only what is of the sites that may be seen, whatever frame it is of", () => {
    const { guest } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents, rules({}));
    const says = (message: string, origin: string) => guest.emit("console-message", { level: "info", message, sourceId: "", lineNumber: 0, frame: { url: `${origin}/`, origin } });
    const asks = (requestId: string, documentURL: string) => guest.debugger.emit("message", {}, "Network.requestWillBeSent", { requestId, documentURL, request: { method: "GET", url: `${documentURL}?token=${requestId}` } });
    says("one", "https://one.example");
    says("two", "https://two.example");
    asks("1", "https://one.example/");
    asks("2", "https://two.example/");
    const only = (origin: string) => ({ url }: { url: string }) => url.startsWith(origin);
    expect(page.consoleLog(only("https://one.example"))).toEqual(["[log] one"]);
    expect(page.networkLog(only("https://two.example"))).toEqual(["GET pending https://two.example/?token=2"]);
  });

  it("writes down nothing of what happens while the person has it, for the agent to read after", () => {
    const { guest } = fakeGuest();
    let taken = false;
    const page = cdpPage(guest as unknown as WebContents, { ...rules({}), isTaken: () => taken });
    const happens = (what: string) => {
      guest.emit("console-message", { level: "info", message: what, sourceId: "", lineNumber: 0, frame: null });
      guest.debugger.emit("message", {}, "Network.requestWillBeSent", { requestId: what, documentURL: "https://one.example/", request: { method: "GET", url: `https://one.example/${what}` } });
      guest.debugger.emit("message", {}, "Network.responseReceived", { requestId: what, response: { status: 200 } });
    };
    happens("before");
    taken = true;
    happens("theirs");
    taken = false;
    happens("after");
    expect(page.consoleLog(() => true)).toEqual(["[log] before", "[log] after"]);
    expect(page.networkLog(() => true)).toEqual(["GET 200 https://one.example/before", "GET 200 https://one.example/after"]);
  });

  it("stops waiting for a page that waits for the person to let it go on", async () => {
    const { guest } = fakeGuest();
    const page = cdpPage(guest as unknown as WebContents, rules({}));
    guest.loadURL = () => new Promise(() => {});
    Object.assign(guest, { isLoading: () => true, isLoadingMainFrame: () => true });
    const loading = page.loadURL("https://one.example/");
    const waiting = page.waitForLoad(60_000);
    setHeldTo(guest as unknown as WebContents, "bank.example");
    await Promise.all([loading, waiting, page.waitForLoad(60_000), page.rests?.()]);
    expect(page.heldTo?.()).toBe("bank.example");
  });
});
