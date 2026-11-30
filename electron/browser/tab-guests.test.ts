import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { answerClose, bindTab, CLOSE_TIMEOUT_MS, releaseUnleased, setTabWindow, tabDriver } from "./tab-guests";

/** Just enough of a guest: its `destroyed` listeners, counted. */
function fakeGuest() {
  const listeners: (() => void)[] = [];
  const guest = {
    once: (event: string, fn: () => void) => {
      if (event === "destroyed") listeners.push(fn);
      return guest;
    },
    isDestroyed: () => false,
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
});
