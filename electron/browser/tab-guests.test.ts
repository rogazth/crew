import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { answerClose, bindTab, CLOSE_TIMEOUT_MS, CRASHED, releaseUnleased, setTabWindow, tabDriver } from "./tab-guests";

/** Just enough of a guest: its `destroyed` listeners, counted. */
function fakeGuest() {
  const listeners: (() => void)[] = [];
  const guest = {
    once: (event: string, fn: () => void) => {
      if (event === "destroyed") listeners.push(fn);
      return guest;
    },
    isDestroyed: () => false,
    isCrashed: () => false,
    setBackgroundThrottling: () => {},
    destroy: () => listeners.splice(0).forEach((fn) => fn()),
    listeners,
  };
  return guest;
}

describe("tab guests", () => {
  it("watches a guest once however often the window reports it, and forgets it when it goes", () => {
    const guest = fakeGuest();
    const other = fakeGuest();
    for (let i = 0; i < 5; i += 1) bindTab("browser:a", guest as unknown as WebContents);
    bindTab("browser:b", other as unknown as WebContents);
    expect(guest.listeners).toHaveLength(1);
    guest.destroy();
    // Only the guest that went is forgotten: nothing leased, so every tab still bound is listed.
    expect(releaseUnleased(new Set())).toEqual(["browser:b"]);
  });

  it("closes a tab through the window and takes its answer, or gives up when none comes", async () => {
    const sent: { channel: string; request: { id: number; tab: string; context: string | null } }[] = [];
    const host = { isDestroyed: () => false, send: (channel: string, request: never) => sent.push({ channel, request }) };
    setTabWindow(host as unknown as WebContents);
    const driver = tabDriver();

    const closing = driver.close("browser:c", { context: "w1", url: "", title: "" });
    expect(sent.at(-1)).toEqual({ channel: "browser:close-tab", request: { id: expect.any(Number), tab: "browser:c", context: "w1" } });
    // Anything but a well-formed answer to this request is ignored.
    answerClose({ id: -1, outcome: "closed" });
    answerClose({ id: sent.at(-1)!.request.id, outcome: "maybe" });
    answerClose({ id: sent.at(-1)!.request.id, outcome: "gone" });
    await expect(closing).resolves.toBe("gone");

    vi.useFakeTimers();
    try {
      const silent = driver.close("browser:d", undefined);
      expect(sent.at(-1)?.request.context).toBeNull();
      vi.advanceTimersByTime(CLOSE_TIMEOUT_MS);
      await expect(silent).rejects.toThrow(/did not close browser:d/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a crashed tab crashed instead of sending it commands that wait out their time", async () => {
    const guest = { ...fakeGuest(), isCrashed: () => true };
    bindTab("browser:e", guest as unknown as WebContents);
    await expect(tabDriver().page("browser:e", undefined)).rejects.toThrow(CRASHED("browser:e"));
  });

  it("lets a page go only on a tab an agent opened, and only until the person uses it", async () => {
    /** Binds a guest with a debugger; `leave` asks the question and says what Crew answered. */
    const driven = (tab: string) => {
      const answers: unknown[] = [];
      const debug = Object.assign(new EventEmitter(), {
        isAttached: () => true,
        detach: () => {},
        sendCommand: async (method: string, params: { accept?: boolean }) => {
          if (method === "Page.handleJavaScriptDialog") answers.push(params.accept);
        },
      });
      const guest = Object.assign(new EventEmitter(), { debugger: debug, isDestroyed: () => false, isCrashed: () => false, setBackgroundThrottling: () => {}, getURL: () => "https://app.example/", mainFrame: { url: "https://app.example/" } });
      bindTab(tab, guest as unknown as WebContents);
      return () => {
        debug.emit("message", {}, "Page.javascriptDialogOpening", { type: "beforeunload" });
        return answers.splice(0);
      };
    };
    const [taken, dropped, persons] = ["browser:taken", "browser:dropped", "browser:persons"] as const;
    const leave = { taken: driven(taken), dropped: driven(dropped), persons: driven(persons) };
    const driver = tabDriver();
    const ref = { context: "w1", url: "", title: "" };
    const all = new Set([taken, dropped, persons]);
    const none = new Set<string>();
    const locked = () => releaseUnleased(all, none, all);
    locked();
    await driver.open(taken, ref);
    await driver.open(dropped, ref);
    await driver.page(persons, ref);
    expect([leave.taken(), leave.dropped(), leave.persons()]).toEqual([[true], [true], [false]]);

    // While the person has control nobody answers for them, and what they left typed there is theirs after.
    releaseUnleased(all, new Set([taken]), new Set([dropped, persons]));
    expect(leave.taken()).toEqual([]);
    locked();
    expect(leave.taken()).toEqual([false]);

    // With no agent on it the tab was the person's to use.
    releaseUnleased(new Set([taken, persons]));
    locked();
    await driver.page(dropped, ref);
    expect(leave.dropped()).toEqual([false]);
    releaseUnleased(new Set());
  });
});
