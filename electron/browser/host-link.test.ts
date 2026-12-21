import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentTools } from "./agent-tools";
import { leaseFeed, linkBrowserHost, onLocalClock } from "./host-link";

describe("host link", () => {
  it("drops a lease list older than one it already acted on", () => {
    const heard: string[][] = [];
    const feed = leaseFeed((tabs) => heard.push([...tabs]));
    feed({ seq: 5, leases: [{ tab: "browser:a" }, { tab: "browser:b" }] });
    // The register reply, built before that change, arrives after it.
    feed({ seq: 4, leases: [{ tab: "browser:a" }] });
    feed({ seq: 5, leases: [{ tab: "browser:a" }, { tab: "browser:b" }] });
    feed({ seq: 6, leases: [] });
    feed({ leases: "junk" });
    expect(heard).toEqual([["browser:a", "browser:b"], ["browser:a", "browser:b"], []]);
  });

  it("says which of the leased tabs the person has control of", () => {
    const heard: string[][][] = [];
    const feed = leaseFeed((tabs, inControl) => heard.push([[...tabs], [...inControl]]));
    feed({ seq: 1, leases: [{ tab: "browser:a", userControl: true }, { tab: "browser:b", userControl: false }, { tab: "browser:c" }] });
    expect(heard).toEqual([[["browser:a", "browser:b", "browser:c"], ["browser:a"]]]);
  });

  it("counts a call's budget from when it got here, not by the sending machine's clock", () => {
    const sent = { callId: 1, tab: "browser:a", tool: "browser_click", args: {}, deadline: 5_000, timeoutMs: 35_000 };
    expect(onLocalClock(sent, 1_000_000).deadline).toBe(1_035_000);
    // A crewd from before the budget was sent keeps its deadline.
    const { timeoutMs: _, ...old } = sent;
    expect(onLocalClock(old, 1_000_000).deadline).toBe(5_000);
  });
});

describe("a host link that goes down", () => {
  class FakeSocket {
    static OPEN = 1;
    static instances: FakeSocket[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((message: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    sent: string[] = [];
    url: string;
    constructor(url: string) {
      this.url = url;
      FakeSocket.instances.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    FakeSocket.instances = [];
  });

  async function registered(heard: string[][]) {
    vi.stubGlobal("WebSocket", FakeSocket);
    const link = linkBrowserHost({
      info: () => ({ url: "ws://127.0.0.1:1", token: "t" }),
      tools: { run: vi.fn(), cancel: vi.fn() } as unknown as AgentTools,
      hello: { name: "Mac", acks: true },
      onLeases: (tabs) => heard.push([...tabs]),
      backoff: () => 60_000,
    });
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    const ws = FakeSocket.instances[0]!;
    ws.readyState = FakeSocket.OPEN;
    ws.onopen?.();
    const register = ws.sent
      .map((raw) => JSON.parse(raw) as { id?: number; method?: string })
      .find((message) => message.method === "browser_host_register");
    ws.onmessage?.({ data: JSON.stringify({ id: register?.id, ok: true, result: { seq: 1, leases: [{ tab: "browser:a" }] } }) });
    expect(link.ready()).toBe(true);
    return { link, ws };
  }

  it("lets go of the leases it held when its crewd drops, so their calls stop", async () => {
    const heard: string[][] = [];
    const { link, ws } = await registered(heard);
    ws.close();
    expect(heard).toEqual([["browser:a"], []]);
    link.stop();
  });

  it("lets go of them when it is paused or stopped too", async () => {
    const heard: string[][] = [];
    const { link } = await registered(heard);
    link.pause();
    expect(heard.at(-1)).toEqual([]);
    link.stop();
  });
});
